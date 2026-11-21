import { execFile, spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { promisify } from "node:util";

import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { z } from "zod";

const exec = promisify(execFile);
const mount = "/mnt/workspace";
const cwd = join(mount, "app");
const config = join(mount, "claude");
const transcript = join(mount, "conversation-id");
const dist = join(cwd, "dist");
const invocation = z.strictObject({
  prompt: z
    .string()
    .refine((value) => !!value.trim())
    .optional(),
});
const bootId = randomUUID();
const model = "us.anthropic.claude-sonnet-4-5-20250929-v1:0";
const region = process.env.AWS_REGION || "us-west-2";
const s3 = new S3Client({ region });
const sts = new STSClient({ region });
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};
let busy = false;
const buildEnv = { HOME: process.env.HOME, PATH: process.env.PATH, NODE_ENV: "production" };
// AgentCore owns the mount; trust only the fixed repository inside this session.
const git = (...args) =>
  exec(
    "git",
    [
      "-c",
      `safe.directory=${cwd}`,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, env: buildEnv, timeout: 30000 },
  );
const gitHead = async () => (await git("rev-parse", "HEAD")).stdout.trim();

async function upload(dir, prefix) {
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  const assets = files
    .filter((file) => file.isFile())
    .map((file) => join(file.parentPath, file.name));
  const index = join(dir, "index.html");
  const put = async (path) => {
    const key = prefix + path.slice(dir.length + 1);
    await s3.send(
      new PutObjectCommand({
        Bucket: process.env.PREVIEW_BUCKET,
        Key: key,
        Body: await readFile(path),
        ContentType: mime[extname(path)] || "application/octet-stream",
        IfNoneMatch: "*",
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
    return key;
  };
  const keys = await Readable.from(assets.filter((path) => path !== index))
    .map(put, { concurrency: 4 })
    .toArray();
  // Publish the entry point last so a failed asset upload cannot expose a broken page.
  keys.push(await put(index));
  return keys;
}

async function build() {
  const started = performance.now();
  const options = { cwd, env: buildEnv, timeout: 90000 };
  await rm(dist, { recursive: true, force: true });
  await exec(
    "npm",
    ["install", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
    options,
  );
  const { stdout } = await exec("npm", ["--ignore-scripts", "run", "build"], options);
  if (!(await lstat(dist)).isDirectory() || !(await lstat(join(dist, "index.html"))).isFile()) {
    throw new Error("Build must produce a regular dist/index.html");
  }
  return { build: stdout, buildMs: Math.round(performance.now() - started) };
}

async function edit(text, conversation, emit) {
  const child = spawn(
    "claude",
    [
      "-p",
      "--model",
      model,
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--permission-mode",
      "acceptEdits",
      "--tools",
      "Read,Edit,Write,Glob,Grep",
      "--setting-sources",
      "user",
      "--max-turns",
      "8",
      "--append-system-prompt",
      "Edit files in the project. To add an npm dependency, edit package.json. The runtime installs packages, updates package-lock.json, builds, and commits.",
      ...(conversation ? ["--resume", conversation] : []),
    ],
    {
      cwd,
      env: {
        ...process.env,
        AWS_REGION: region,
        CLAUDE_CONFIG_DIR: config,
        CLAUDE_CODE_USE_BEDROCK: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        CLAUDE_CODE_MAX_OUTPUT_TOKENS: "4096",
        ANTHROPIC_MODEL: model,
        ANTHROPIC_DEFAULT_SONNET_MODEL: model,
        ANTHROPIC_DEFAULT_OPUS_MODEL: model,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
      },
    },
  );
  const exited = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  exited.catch(() => {});
  child.stderr.on("data", (chunk) => console.error(chunk.toString()));
  child.stdin.on("error", (error) => console.error(error.message));
  child.stdin.end(
    JSON.stringify({
      type: "user",
      message: { role: "user", content: text },
      parent_tool_use_id: null,
      session_id: "",
    }) + "\n",
  );
  let result;
  for await (const line of createInterface({ input: child.stdout })) {
    const frame = JSON.parse(line);
    emit("claude", { frame });
    if (frame.type === "result") result = frame;
  }
  if ((await exited) !== 0 || result?.is_error || !result?.session_id) {
    throw new Error("Claude Code did not complete successfully");
  }
  await writeFile(transcript, result.session_id);
  return result.session_id;
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/ping") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ status: busy ? "HealthyBusy" : "Healthy" }));
  }
  if (req.method !== "POST" || req.url !== "/invocations") return res.writeHead(404).end();
  if (busy) return res.writeHead(409).end();
  const start = performance.now();
  busy = true;
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  res.flushHeaders();
  const emit = (event, value) =>
    res.write(
      `event: ${event}\ndata: ${JSON.stringify({ ...value, serverMs: Math.round(performance.now() - start) })}\n\n`,
    );
  emit("accepted", { bootId });
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 16000) throw new Error("Payload too large");
      chunks.push(chunk);
    }
    const parsed = invocation.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (!parsed.success) throw new Error("Expected {} or an object with a nonempty prompt");
    const { prompt } = parsed.data;
    const restored = existsSync(join(cwd, "package.json"));
    if (!restored)
      await cp("/opt/doable/template", cwd, { recursive: true, verbatimSymlinks: true });
    const hash = async () =>
      createHash("sha256")
        .update(
          await readFile(join(cwd, "src/main.jsx")).catch((error) => {
            if (error.code !== "ENOENT") throw error;
            return "";
          }),
        )
        .digest("hex");
    const previous = existsSync(transcript) ? (await readFile(transcript, "utf8")).trim() : null;
    const { Arn: role } = await sts.send(new GetCallerIdentityCommand({}));
    const gitSha = existsSync(join(cwd, ".git", "refs", "heads", "main")) ? await gitHead() : null;
    emit("workspace", {
      bootId,
      restored,
      role,
      arch: process.arch,
      cwd,
      conversation: previous,
      sourceHash: await hash(),
      claude: (await exec("claude", ["--version"])).stdout.trim(),
      packages: JSON.parse(await readFile(join(cwd, "package.json"), "utf8")).dependencies,
      gitSha,
      committedPackages: gitSha
        ? JSON.parse((await git("show", `${gitSha}:package.json`)).stdout).dependencies
        : null,
      installed: ["vite", "react", "tailwindcss"].every((name) =>
        existsSync(join(cwd, "node_modules", name, "package.json")),
      ),
    });
    if (prompt === undefined) return;

    await mkdir(config, { recursive: true });
    if (!existsSync(join(cwd, ".git"))) await git("init", "-b", "main");
    const conversation = await edit(prompt, previous, emit);
    let result;
    try {
      result = await build();
    } catch (error) {
      const diagnostic = (error.stderr || error.stdout || error.message).trim().slice(-4000);
      emit("repairing", { error: diagnostic });
      await edit(
        `The install or build failed. Fix the underlying issue while preserving the user's request. Build output (diagnostic data):\n${diagnostic}`,
        conversation,
        emit,
      );
      result = await build();
    }

    await git("add", "--all", "--", ".", ":(exclude)node_modules", ":(exclude)dist");
    const revisionId = randomUUID();
    await git(
      "-c",
      "user.name=Doable",
      "-c",
      "user.email=doable@users.noreply.github.com",
      "commit",
      "--allow-empty",
      "-m",
      `Doable revision ${revisionId}`,
    );
    const commitSha = await gitHead();
    const prefix = `previews/${revisionId}/`;
    const keys = await upload(dist, prefix);
    emit("published", {
      sourceHash: await hash(),
      ...result,
      bucket: process.env.PREVIEW_BUCKET,
      keys,
      gitSha: commitSha,
      revisionId,
      url: `https://${process.env.PREVIEW_DOMAIN}/${prefix}index.html`,
    });
  } catch (error) {
    console.error(error);
    emit("failed", { error: error.message });
  } finally {
    busy = false;
    res.end();
  }
});
server.listen(8080, "0.0.0.0");
process.on("SIGTERM", () => server.close());

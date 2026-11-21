import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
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

import { exportCommitTree } from "./commit-tree.mjs";
import { captureTree, inspectProject, turnChanges } from "./workbench.mjs";

const exec = promisify(execFile);
const mount = "/mnt/workspace";
const cwd = join(mount, "app");
const config = join(mount, "claude");
const transcript = join(mount, "conversation-id");
const dist = join(cwd, "dist");
const tokenPath = "/run/secrets/doable-claude-token";
const invocation = z.strictObject({
  prompt: z
    .string()
    .refine((value) => !!value.trim())
    .optional(),
});
const inspection = z.strictObject({ op: z.enum(["list", "read"]), path: z.string().max(1024) });
const bootId = randomUUID();
const region = process.env.AWS_REGION || "us-west-2";
const localPreview = process.env.DOABLE_LOCAL_PREVIEW_ORIGIN;
if (localPreview && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(localPreview)) {
  throw new Error("Expected a loopback local preview origin");
}
const s3 = new S3Client({ region, forcePathStyle: !!localPreview });
const sts = new STSClient({ region });
const projectIdHeader = "x-amzn-bedrock-agentcore-runtime-session-id";
const trustedOperatorEdits = process.env.DOABLE_TRUSTED_OPERATOR_EDITS === "yes";
const exportBucket = process.env.EXPORT_BUCKET;
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};
let busy = false;
const buildEnv = { HOME: process.env.HOME, PATH: process.env.PATH, NODE_ENV: "production" };
// AgentCore owns the mount; trust only the fixed repository inside this session.
const runGit = (options, args) =>
  exec(
    "git",
    [
      "-c",
      `safe.directory=${cwd}`,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      "--no-replace-objects",
      ...args,
    ],
    { cwd, env: buildEnv, timeout: 30000, ...options },
  );
const git = (...args) => runGit({}, args);
const gitBytes = (...args) => runGit({ encoding: "buffer", maxBuffer: 25 * 1024 * 1024 }, args);
const gitHead = async () => (await git("rev-parse", "HEAD")).stdout.trim();
const snapshot = () => captureTree(runGit, cwd, mount, buildEnv);
const tail = (text) => Buffer.from(text).subarray(-8192).toString();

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

async function build(attempt, emit) {
  const started = performance.now();
  const options = { cwd, env: buildEnv, timeout: 90000 };
  await rm(dist, { recursive: true, force: true });
  const run = async (phase, args) => {
    const report = ({ stdout = "", stderr = "" }, ok) => {
      emit("build-output", {
        attempt,
        phase,
        stdout: tail(stdout),
        stderr: tail(stderr),
        ok,
        truncated: Buffer.byteLength(stdout) > 8192 || Buffer.byteLength(stderr) > 8192,
      });
      return tail(stdout);
    };
    return exec("npm", args, options).then(
      (result) => report(result, true),
      (error) => {
        report(error, false);
        throw error;
      },
    );
  };
  await run("install", ["install", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund"]);
  const stdout = await run("build", ["--ignore-scripts", "run", "build"]);
  if (!(await lstat(dist)).isDirectory() || !(await lstat(join(dist, "index.html"))).isFile()) {
    throw new Error("Build must produce a regular dist/index.html");
  }
  return { build: stdout, buildMs: Math.round(performance.now() - started) };
}

async function edit(text, conversation, token, emit) {
  const child = spawn(
    "claude",
    [
      "-p",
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
        ...buildEnv,
        CLAUDE_CONFIG_DIR: config,
        CLAUDE_CODE_OAUTH_TOKEN: token,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        CLAUDE_CODE_MAX_OUTPUT_TOKENS: "4096",
      },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const exited = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  exited.catch(() => {});
  child.stdin.on("error", () => {});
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
    let frame;
    try {
      frame = JSON.parse(line);
    } catch {
      child.kill();
      await exited;
      throw new Error("Claude Code returned an invalid stream frame");
    }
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
  let token;
  const redact = (value) => (token ? value.replaceAll(token, "[redacted]") : value);
  const emit = (event, value) => {
    const frame = `event: ${event}\ndata: ${redact(JSON.stringify({ ...value, serverMs: Math.round(performance.now() - start) }))}\n\n`;
    if (Buffer.byteLength(frame) >= 256 * 1024) throw new Error("Runtime event exceeds size limit");
    res.write(frame);
  };
  let before;
  const finishChanges = async () => {
    if (before === undefined) return;
    const base = before;
    before = undefined;
    const unavailable = { files: [], truncated: true };
    const changes = base
      ? await snapshot()
          .then((after) => turnChanges(runGit, base, after))
          .catch(() => unavailable)
      : unavailable;
    emit("changes", changes);
  };
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 16000) throw new Error("Payload too large");
      chunks.push(chunk);
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const browse = inspection.safeParse(payload);
    const projectId = z.uuid().safeParse(req.headers[projectIdHeader]);
    if (browse.success) {
      if (!trustedOperatorEdits || !projectId.success)
        throw new Error("Project inspection disabled");
      const { op, path } = browse.data;
      emit(op === "list" ? "files" : "file", await inspectProject(cwd, op, path));
      return;
    }
    emit("accepted", { bootId });
    const parsed = invocation.safeParse(payload);
    if (!parsed.success) throw new Error("Expected {} or an object with a nonempty prompt");
    const { prompt } = parsed.data;
    if (prompt !== undefined) {
      if (!trustedOperatorEdits) throw new Error("Edits disabled: isolated builds are unavailable");
      if (!projectId.success) throw new Error("Expected an AgentCore project UUID");
      if (!exportBucket) throw new Error("Committed-tree export bucket is not configured");
      token = await readFile(tokenPath, "utf8")
        .then((value) => value.trim())
        .catch(() => "");
      if (!/^sk-ant-oat01-[\w-]+$/.test(token)) {
        throw new Error("Claude subscription not connected");
      }
    }
    const restored = existsSync(join(cwd, "package.json"));
    if (!restored)
      await cp("/opt/doable/template", cwd, { recursive: true, verbatimSymlinks: true });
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
      claude: (await exec("claude", ["--version"], { env: buildEnv })).stdout.trim(),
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
    before = await snapshot().catch(() => null);
    const conversation = await edit(prompt, previous, token, emit);
    let result;
    try {
      result = await build(1, emit);
    } catch (error) {
      const diagnostic = redact(error.stderr || error.stdout || error.message).trim().slice(-4000);
      emit("repairing", { error: diagnostic });
      await edit(
        `The install or build failed. Fix the underlying issue while preserving the user's request. Build output (diagnostic data):\n${diagnostic}`,
        conversation,
        token,
        emit,
      );
      result = await build(2, emit);
    }

    await git("add", "--all", "--", ".", ":(exclude)node_modules", ":(exclude)dist");
    // Guard against accidental literal copies. This is not a sandbox or a general secret scanner.
    const containsToken = await git("grep", "--cached", "-q", "-F", "-f", tokenPath, "--").then(
      () => true,
      (error) => {
        if (error.code !== 1) throw error;
        return false;
      },
    );
    if (containsToken) throw new Error("A staged file contains the subscription credential");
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
    const { gitTreeSha, body } = await exportCommitTree(gitBytes, commitSha);
    const exportKey = `commits/${projectId.data}/${revisionId}/${commitSha}.json`;
    await s3.send(
      new PutObjectCommand({
        Bucket: exportBucket,
        Key: exportKey,
        Body: body,
        ContentType: "application/json",
        IfNoneMatch: "*",
        ExpectedBucketOwner: "280545917044",
      }),
    );
    const prefix = `previews/${revisionId}/`;
    const keys = await upload(dist, prefix);
    await finishChanges();
    emit("published", {
      ...result,
      bucket: process.env.PREVIEW_BUCKET,
      keys,
      gitSha: commitSha,
      gitTreeSha,
      exportKey,
      revisionId,
      url: `${localPreview ?? `https://${process.env.PREVIEW_DOMAIN}`}/${prefix}index.html`,
    });
  } catch (error) {
    console.error(redact(error.message));
    await finishChanges();
    emit("failed", { error: error.message.slice(0, 4096) });
  } finally {
    busy = false;
    res.end();
  }
});
server.listen(8080, "0.0.0.0");
process.on("SIGTERM", () => server.close());

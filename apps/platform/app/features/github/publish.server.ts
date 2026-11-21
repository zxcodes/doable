import "@tanstack/react-start/server-only";
import { Buffer } from "node:buffer";
import { Readable } from "node:stream";

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";

import { readGitHubAccess } from "@/features/auth/auth.server";

const maxExportBytes = 25 * 1024 * 1024;
const exportsClient = new S3Client({ region: process.env.AWS_REGION ?? "us-west-2" });
const gitSha = z.string().regex(/^[a-f0-9]{40}$/);
const githubId = z.number().int().positive();
const githubLogin = z.string().regex(/^[\da-z-]{1,39}$/i);
const repositoryName = z.string().regex(/^[\w.-]{1,100}$/);
const repoInfo = z.object({
  name: repositoryName,
  owner: z.object({ id: githubId, login: githubLogin }),
  private: z.literal(false),
  default_branch: z.string().min(1),
});
const sourceTree = z.strictObject({
  files: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(1024),
        mode: z.enum(["100644", "100755"]),
        contentBase64: z.string().max(maxExportBytes),
      }),
    )
    .max(2000),
});

function decodeFiles({ files }: z.infer<typeof sourceTree>) {
  const seen = new Set<string>();
  const directories = new Set<string>();
  for (const file of files) {
    const parts = file.path.split("/");
    if (
      /[\\\p{Cc}]/u.test(file.path) ||
      Buffer.byteLength(file.path) > 1024 ||
      parts.some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          part.toLowerCase() === ".git" ||
          Buffer.byteLength(part) > 255,
      ) ||
      file.path.toLowerCase().startsWith(".github/workflows/") ||
      seen.has(file.path) ||
      directories.has(file.path)
    )
      throw new Error("Invalid or unsupported GitHub source path");

    for (let end = file.path.indexOf("/"); end !== -1; end = file.path.indexOf("/", end + 1)) {
      const directory = file.path.slice(0, end);
      if (seen.has(directory)) throw new Error("Conflicting GitHub source paths");
      directories.add(directory);
    }
    seen.add(file.path);
  }

  return files.map(({ path, mode, contentBase64 }) => {
    const content = Buffer.from(contentBase64, "base64");
    if (content.toString("base64") !== contentBase64)
      throw new Error("Invalid source blob encoding");
    return { path, mode, content };
  });
}

async function githubForSession(headers: Headers) {
  const { ownerId, accessToken } = await readGitHubAccess(headers);
  async function request<T>(path: string, schema: z.ZodType<T>, method = "GET", body?: string) {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2026-03-10",
        "Content-Type": "application/json",
        "User-Agent": "Doable",
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new Error("Unable to reach GitHub");
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`GitHub request failed (${response.status})`);
    }
    const result = schema.safeParse(await response.json());
    if (!result.success) throw new Error("Unexpected response from GitHub");
    return result.data;
  }

  // Better Auth does not bind the encrypted account cookie to the DB-less session.
  const account = await request("/user", z.object({ id: githubId, login: githubLogin }));
  if (String(account.id) !== ownerId) throw new Error("GitHub account does not match your session");
  return { account, request };
}

export async function createPublicRepository(
  headers: Headers,
  input: { projectId: string; title: string },
) {
  const projectId = z.uuid().parse(input.projectId);
  const title = input.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const name = `${title || "doable"}-${projectId}`;
  const { account, request } = await githubForSession(headers);
  // GitHub's Git Data API cannot create the initial ref in an empty repository.
  const repo = await request(
    "/user/repos",
    repoInfo,
    "POST",
    JSON.stringify({ name, private: false, auto_init: true }),
  );
  if (repo.owner.id !== account.id || repo.name !== name)
    throw new Error("Unexpected GitHub repository");
  return `${repo.owner.login}/${repo.name}`;
}

// Only call under the turn lease with the persisted project and its successful runtime event.
export async function publishExportedTurn(
  headers: Headers,
  input: {
    project: { ownerId: string; id: string; repository: string };
    turnId: string;
    revision: { revisionId: string; gitSha: string; gitTreeSha: string; exportKey: string };
  },
) {
  const projectId = z.uuid().parse(input.project.id);
  const revisionId = z.uuid().parse(input.revision.revisionId);
  const runtimeCommit = gitSha.parse(input.revision.gitSha);
  const expectedTree = gitSha.parse(input.revision.gitTreeSha);
  const message = `Doable turn ${z.uuid().parse(input.turnId)}`;
  const key = `commits/${projectId}/${revisionId}/${runtimeCommit}.json`;
  if (input.revision.exportKey !== key)
    throw new Error("Runtime export key does not match the turn");

  const [owner, name] = z
    .tuple([githubLogin, repositoryName])
    .parse(input.project.repository.split("/"));
  if (!name.endsWith(`-${projectId}`))
    throw new Error("GitHub repository does not match the project");
  const { account, request } = await githubForSession(headers);
  if (
    String(account.id) !== input.project.ownerId ||
    owner.toLowerCase() !== account.login.toLowerCase()
  ) {
    throw new Error("GitHub repository does not belong to your account");
  }

  const bucket = process.env.DOABLE_EXPORT_BUCKET;
  if (!bucket) throw new Error("Private runtime export bucket is not configured");
  const { Body, ContentLength } = await exportsClient.send(
    new GetObjectCommand({ Bucket: bucket, Key: key, ExpectedBucketOwner: "280545917044" }),
    { abortSignal: AbortSignal.timeout(30_000) },
  );
  if (!(Body instanceof Readable)) {
    if (Body) await Body.transformToWebStream().cancel();
    throw new Error("Runtime export has no readable body");
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    if (ContentLength !== undefined && ContentLength > maxExportBytes) {
      throw new Error("Runtime export exceeds 25 MiB");
    }
    for await (const chunk of Body) {
      if (!Buffer.isBuffer(chunk)) throw new Error("Runtime export stream did not return bytes");
      bytes += chunk.byteLength;
      if (bytes > maxExportBytes) throw new Error("Runtime export exceeds 25 MiB");
      chunks.push(chunk);
    }
  } finally {
    Body.destroy();
  }
  let json: unknown;
  try {
    json = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes)),
    );
  } catch {
    throw new Error("Runtime export is not valid UTF-8 JSON");
  }
  const parsed = sourceTree.safeParse(json);
  if (!parsed.success) throw new Error("Invalid GitHub source tree");
  const files = decodeFiles(parsed.data);

  const repository = `/repos/${owner}/${name}`;
  const repo = await request(repository, repoInfo);
  if (repo.owner.id !== account.id || repo.name !== name)
    throw new Error("GitHub repository does not belong to your account");
  const ref = `${repository}/git/refs/heads/${repo.default_branch.split("/").map(encodeURIComponent).join("/")}`;
  const head = await request(ref, z.object({ object: z.object({ sha: gitSha }) }));
  const parent = head.object.sha;
  const current = await request(
    `${repository}/git/commits/${parent}`,
    z.object({ message: z.string(), tree: z.object({ sha: gitSha }) }),
  );
  if (current.message === message) {
    if (current.tree.sha !== expectedTree)
      throw new Error("This turn already published a different GitHub tree");
    return { sha: parent, url: `https://github.com/${owner}/${name}/commit/${parent}` };
  }

  const shaResponse = z.object({ sha: gitSha });
  if (current.tree.sha !== expectedTree) {
    const tree = [];
    for (const { path, mode, content } of files) {
      const entry = { path, mode, type: "blob" };
      const text = content.toString("utf8");
      if (Buffer.from(text).equals(content)) {
        tree.push({ ...entry, content: text });
      } else {
        const blob = await request(
          `${repository}/git/blobs`,
          shaResponse,
          "POST",
          JSON.stringify({
            content: content.toString("base64"),
            encoding: "base64",
          }),
        );
        tree.push({ ...entry, sha: blob.sha });
      }
    }
    // No base_tree: the commit represents the entire exported tree, including deletions.
    const created = await request(
      `${repository}/git/trees`,
      shaResponse,
      "POST",
      JSON.stringify({ tree }),
    );
    if (created.sha !== expectedTree)
      throw new Error("GitHub tree does not match the runtime commit");
  }

  const commit = await request(
    `${repository}/git/commits`,
    shaResponse,
    "POST",
    JSON.stringify({
      message,
      tree: expectedTree,
      parents: [parent],
    }),
  );
  await request(
    ref,
    z.object({ object: z.object({ sha: z.literal(commit.sha) }) }),
    "PATCH",
    JSON.stringify({
      sha: commit.sha,
      force: false,
    }),
  );
  return { sha: commit.sha, url: `https://github.com/${owner}/${name}/commit/${commit.sha}` };
}

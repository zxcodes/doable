import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { lstat, stat } from "node:fs/promises";
import { promisify } from "node:util";

import { z } from "zod";

import {
  reviewerForOwner,
  reviewerMode,
  ReviewerClaudeError,
  sandboxClaudeSource,
} from "../auth/reviewers.server";
import type { Sandbox } from "./sandbox.server";

const exec = promisify(execFile);
const port = z.string().regex(/^127\.0\.0\.1:[1-9]\d{0,4}$/u);
const label = "doable.local.sandbox";
const reviewerLabel = "doable.local.reviewer";
const sandboxImageLimit = "1g";

async function docker(args: string[], authority?: string) {
  const { stdout } = await exec("docker", args, {
    timeout: 30_000,
    env: authority ? { ...process.env, DOABLE_CHAT_AUTHORITY: authority } : process.env,
  });
  return stdout.trim();
}

async function endpoints(name: string, authority: string) {
  const [api, preview] = await Promise.all([
    docker(["port", name, "8080/tcp"]),
    docker(["port", name, "5173/tcp"]),
  ]);
  const runtime = new URL(`http://${port.parse(api)}`);
  return {
    runtime,
    authority,
    previewOrigin: `http://localhost:${port.parse(preview).split(":")[1]}`,
  };
}

const threadContainer =
  /^doable-local-thread-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/u;

/** Projects whose local sandbox container is running, read without starting any. */
export async function runningDockerProjects() {
  const names = await docker([
    "ps",
    "--filter",
    `label=${label}`,
    "--filter",
    "status=running",
    "--format",
    "{{.Names}}",
  ]);
  return new Set(
    names
      .split("\n")
      .map((name) => threadContainer.exec(name)?.[1])
      .filter((id) => id !== undefined),
  );
}

/** A running local sandbox, or null; never starts one. */
export async function findDockerSandbox(projectId: string): Promise<Sandbox | null> {
  const secret = process.env.DOABLE_LOCAL_SANDBOX_SECRET;
  if (!secret || !(await runningDockerProjects()).has(projectId)) return null;
  const authority = createHmac("sha256", secret).update(projectId).digest("hex");
  return endpoints(`doable-local-thread-${projectId}`, authority);
}

// Each local stack reaps only reviewer containers it launched, never an owner's container.
function localReviewerLabel(secret: string) {
  return `${reviewerLabel}=${createHmac("sha256", secret).update("reviewer-containers").digest("hex")}`;
}

export async function stopClosedReviewerContainers() {
  const secret = process.env.DOABLE_LOCAL_SANDBOX_SECRET;
  if (!secret || reviewerMode()) return;
  const ids = await docker([
    "ps",
    "--filter",
    `label=${label}`,
    "--filter",
    `label=${localReviewerLabel(secret)}`,
    "--format",
    "{{.ID}}",
  ]);
  if (ids) await docker(["stop", ...ids.split("\n")]);
}

export async function startDockerSandbox(projectId: string, ownerId: string): Promise<Sandbox> {
  const image = process.env.DOABLE_LOCAL_IMAGE;
  const token = sandboxClaudeSource(ownerId);
  const secret = process.env.DOABLE_LOCAL_SANDBOX_SECRET;
  const reviewer = reviewerForOwner(ownerId);
  if (reviewer) {
    const file = token ? await lstat(token).catch(() => null) : null;
    const ownerFile = process.env.DOABLE_LOCAL_TOKEN_FILE
      ? await stat(process.env.DOABLE_LOCAL_TOKEN_FILE).catch(() => null)
      : null;
    if (
      !file?.isFile() ||
      !file.size ||
      (file.mode & 0o777) !== 0o600 ||
      (ownerFile && file.dev === ownerFile.dev && file.ino === ownerFile.ino)
    )
      throw new ReviewerClaudeError();
  }
  if (!image || !token || !secret) throw new Error("Local sandboxes are unavailable");
  if (projectId === process.env.DOABLE_LOCAL_SESSION_ID) {
    if (reviewer) throw new ReviewerClaudeError();
    const authority = process.env.DOABLE_CHAT_AUTHORITY;
    if (!authority) throw new Error("The original chat sandbox is unavailable");
    await docker(["start", "doable-local-chat"]);
    return endpoints("doable-local-chat", authority);
  }

  const name = `doable-local-thread-${projectId}`;
  const authority = createHmac("sha256", secret).update(projectId).digest("hex");
  const containers = await docker([
    "ps",
    "-a",
    "--filter",
    `label=${label}`,
    "--format",
    "{{.Names}} {{.State}}",
  ]);
  const entries = containers ? containers.split("\n") : [];
  const state = entries.find((entry) => entry.startsWith(`${name} `))?.split(" ")[1];
  if (state && reviewer) {
    // Inspect only mount metadata, never the container environment or secret contents.
    const source = await docker([
      "inspect",
      "--format",
      '{{range .Mounts}}{{if and (eq .Destination "/run/secrets/doable-claude-token") (eq .Type "bind") (not .RW)}}{{.Source}}{{end}}{{end}}',
      name,
    ]);
    const marker = await docker([
      "inspect",
      "--format",
      `{{index .Config.Labels "${reviewerLabel}"}}`,
      name,
    ]);
    if (source !== token || `${reviewerLabel}=${marker}` !== localReviewerLabel(secret))
      throw new ReviewerClaudeError();
  }
  if (state === "running") return endpoints(name, authority);
  if (state) {
    await docker(["start", name]);
    return endpoints(name, authority);
  }

  const network = await docker([
    "network",
    "ls",
    "--filter",
    `name=^${name}$`,
    "--format",
    "{{.Name}}",
  ]);
  if (!network) await docker(["network", "create", name]);
  const workspace = `type=volume,src=${name},dst=/mnt/workspace`;
  await docker([
    "run",
    "--pull=never",
    "--rm",
    "--network",
    "none",
    "--user",
    "0:0",
    "--mount",
    workspace,
    "--entrypoint",
    "chown",
    image,
    "1000:1000",
    "/mnt/workspace",
  ]);
  await docker(
    [
      "run",
      "--pull=never",
      "-d",
      "--name",
      name,
      "--label",
      label,
      ...(reviewer ? ["--label", localReviewerLabel(secret)] : []),
      "--network",
      name,
      "--memory",
      sandboxImageLimit,
      "-p",
      "127.0.0.1::8080",
      "-p",
      "127.0.0.1::5173",
      "--mount",
      workspace,
      "--mount",
      `type=bind,src=${token},dst=/run/secrets/doable-claude-token,readonly`,
      "-e",
      "DOABLE_CHAT_AUTHORITY",
      image,
    ],
    authority,
  );
  return endpoints(name, authority);
}

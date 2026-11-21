import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { promisify } from "node:util";

import { z } from "zod";

import type { Sandbox } from "./sandbox.server";

const exec = promisify(execFile);
const port = z.string().regex(/^127\.0\.0\.1:[1-9]\d{0,4}$/u);
const label = "doable.local.sandbox";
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

export async function startDockerSandbox(projectId: string): Promise<Sandbox> {
  const image = process.env.DOABLE_LOCAL_IMAGE;
  const token = process.env.DOABLE_LOCAL_TOKEN_FILE;
  const secret = process.env.DOABLE_LOCAL_SANDBOX_SECRET;
  if (!image || !token || !secret) throw new Error("Local sandboxes are unavailable");
  if (projectId === process.env.DOABLE_LOCAL_SESSION_ID) {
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

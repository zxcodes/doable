import "@tanstack/react-start/server-only";
import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { ModelCatalogSchema, type ModelCatalog } from "@doable/protocol/models";
import { z } from "zod";

import {
  getCodexModelCatalog,
  peekCodexModelCatalog,
  PREFERRED_CODEX_MODEL,
} from "./codex-models.server";

const Id = z.string().min(1).max(256);
/** Recorded from the pinned Claude Code 2.1.330 `initialize` control response. */
const ClaudeInitialize = z.looseObject({
  claude_code_version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  models: z
    .array(
      z.looseObject({
        value: Id,
        displayName: z.string(),
        description: z.string(),
        supportsEffort: z.boolean().optional(),
        supportedEffortLevels: z.array(Id).optional(),
      }),
    )
    .min(1)
    .max(2000),
});
const ControlResponse = z.looseObject({
  type: z.literal("control_response"),
  response: z.looseObject({
    request_id: z.string(),
    subtype: z.string(),
    response: z.unknown().optional(),
  }),
});

const maxAgeMs = 5 * 60_000;
let cached: ModelCatalog | undefined;
let pending: Promise<ModelCatalog> | undefined;

/** Normalize only native metadata; keep identifiers, aliases and effort choices unchanged. */
function normalize(initialized: z.infer<typeof ClaudeInitialize>): ModelCatalog {
  const models = initialized.models.map((model, index) => {
    const option: ModelCatalog["models"][number] = {
      id: model.value,
      name: model.displayName,
      description: model.description,
      isDefault: index === 0,
    };
    if (model.supportsEffort && model.supportedEffortLevels?.length)
      option.reasoning = { options: model.supportedEffortLevels.map((value) => ({ value })) };
    return option;
  });
  return ModelCatalogSchema.parse({
    models: [...new Map(models.map((model) => [model.id, model])).values()],
    source: `claude-code · native API · ${initialized.claude_code_version}`,
    nativeVersion: initialized.claude_code_version,
    fetchedAt: new Date().toISOString(),
  });
}

/**
 * A short-lived container on the sandbox image sends only `initialize`: no prompt and no turn.
 * The subscription token stays in its read-only mount and never enters argv or the response.
 */
function discover(): Promise<ModelCatalog> {
  const cloud = process.env.DOABLE_SANDBOX_DRIVER === "fargate";
  const image = process.env.DOABLE_LOCAL_IMAGE;
  const token = process.env.DOABLE_LOCAL_TOKEN_FILE;
  if (!cloud && (!image || !token))
    return Promise.reject(new Error("Local sandboxes are unavailable"));
  const name = `doable-model-discovery-${crypto.randomUUID()}`;
  const requestId = `models-${crypto.randomUUID()}`;
  const child = cloud
    ? spawn(
        "claude",
        ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
        {
          cwd: "/tmp",
          stdio: ["pipe", "pipe", "ignore"],
          env: {
            PATH: process.env.PATH,
            HOME: "/tmp",
            CLAUDE_CONFIG_DIR: "/tmp/doable-models",
            CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN,
          },
        },
      )
    : spawn(
        "docker",
        [
          "run",
          "--pull=never",
          "--rm",
          "-i",
          "--name",
          name,
          "--memory",
          "512m",
          "--mount",
          `type=bind,src=${token},dst=/run/secrets/doable-claude-token,readonly`,
          "--entrypoint",
          "sh",
          image ?? "",
          "-c",
          'mkdir -p /tmp/discovery && cd /tmp/discovery && CLAUDE_CONFIG_DIR=/tmp/claude CLAUDE_CODE_OAUTH_TOKEN="$(cat /run/secrets/doable-claude-token)" exec claude -p --input-format stream-json --output-format stream-json --verbose --permission-mode bypassPermissions',
        ],
        { stdio: ["pipe", "pipe", "ignore"] },
      );
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<ModelCatalog>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Model discovery timed out")), 45_000);
    child.stdin.once("error", () => undefined);
    child.once("error", () => reject(new Error("Model discovery could not start")));
    child.once("exit", () => reject(new Error("Model discovery ended without a catalog")));
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.length > 4 * 1024 * 1024) return;
      try {
        const frame = ControlResponse.safeParse(JSON.parse(line));
        if (!frame.success || frame.data.response.request_id !== requestId) return;
        if (frame.data.response.subtype !== "success")
          throw new Error("Claude rejected model discovery");
        resolve(normalize(ClaudeInitialize.parse(frame.data.response.response)));
      } catch {
        reject(new Error("Model discovery returned an invalid response"));
      }
    });
    child.stdin.write(
      `${JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "initialize" } })}\n`,
    );
  }).finally(() => {
    clearTimeout(timer);
    child.stdin.end();
    // The container is --rm; killing an already-exited one is harmless.
    if (cloud) child.kill();
    else execFile("docker", ["kill", name], () => undefined);
  });
}

/** The catalog depends on the subscription and pinned binary, not on a thread. */
export function getModelCatalog(agent: "claude" | "codex"): Promise<ModelCatalog> {
  if (agent === "codex") return getCodexModelCatalog();
  if (cached && Date.now() - Date.parse(cached.fetchedAt) < maxAgeMs)
    return Promise.resolve(cached);
  pending ??= discover()
    .then((catalog) => (cached = catalog))
    .finally(() => (pending = undefined));
  return pending;
}

type ModelChoice = { model?: string; effort?: string };

/**
 * Only identifiers and efforts the catalog offers may reach `--model`/`--effort`; null refuses
 * the choice. Without a model the catalog's default runs, so Codex runs Doable's preferred
 * model rather than picking its own. Effort stays the model's default unless one was picked.
 */
export function chooseModel(
  catalog: ModelCatalog,
  model: string | undefined,
  effort: string | undefined,
): ModelChoice | null {
  if (model === undefined && effort !== undefined) return null;
  const option = catalog.models.find((candidate) =>
    model === undefined ? candidate.isDefault : candidate.id === model,
  );
  if (!option) return model === undefined ? {} : null;
  if (effort === undefined) return { model: option.id };
  return option.reasoning?.options.some((candidate) => candidate.value === effort)
    ? { model: option.id, effort }
    : null;
}

/**
 * A Codex choice against the last catalog read, or none yet. Before any catalog an explicit pick
 * goes through unchecked (app-server refuses an unknown model, and it travels as JSON, not argv)
 * and no model runs the preferred one. The preferred model the catalog no longer offers came from
 * that default, not the owner, so it falls back to the catalog's default.
 */
export function chooseCodexModel(
  catalog: ModelCatalog | undefined,
  model: string | undefined,
  effort: string | undefined,
): ModelChoice | null {
  if (model === undefined && effort !== undefined) return null;
  if (!catalog) {
    if (model === undefined) return { model: PREFERRED_CODEX_MODEL };
    return effort === undefined ? { model } : { model, effort };
  }
  const offered = catalog.models.some((candidate) => candidate.id === model);
  if (model !== PREFERRED_CODEX_MODEL || offered) return chooseModel(catalog, model, effort);
  const fallback = catalog.models.find((candidate) => candidate.isDefault)?.id;
  const kept = fallback === undefined ? null : chooseModel(catalog, fallback, effort);
  return kept ?? chooseModel(catalog, undefined, undefined);
}

/**
 * The model and effort a send runs with. Claude's clients always name a model (its alias is
 * `default`). A Codex send never waits for discovery: it is checked against the last catalog
 * read (see `chooseCodexModel`).
 */
export async function resolveModelChoice(
  model: string | undefined,
  effort: string | undefined,
  agent: "claude" | "codex",
): Promise<ModelChoice | null> {
  if (agent === "codex") return chooseCodexModel(peekCodexModelCatalog(), model, effort);
  if (model === undefined) return effort === undefined ? {} : null;
  return chooseModel(await getModelCatalog(agent), model, effort);
}

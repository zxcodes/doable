import "@tanstack/react-start/server-only";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { JsonValueSchema, type JsonValue } from "@doable/protocol/contracts";
import { ModelCatalogSchema, type ModelCatalog } from "@doable/protocol/models";
import { z } from "zod";

const Id = z.string().min(1).max(256);
const CodexModels = z.looseObject({
  data: z
    .array(
      z.looseObject({
        model: Id,
        displayName: z.string(),
        description: z.string(),
        isDefault: z.boolean(),
        supportedReasoningEfforts: z
          .array(
            z.looseObject({
              reasoningEffort: Id,
              description: z.string(),
            }),
          )
          .optional(),
        defaultReasoningEffort: Id.optional(),
      }),
    )
    .max(2000),
  nextCursor: z.string().nullable().optional(),
});
/**
 * Doable's Codex default when the owner picks no model: Codex's own default is too slow for a
 * race. A catalog without it keeps the native default.
 */
export const PREFERRED_CODEX_MODEL = "gpt-5.6-sol";

/**
 * Normalize only native metadata; keep identifiers, order, aliases and effort choices unchanged,
 * except that the preferred model, when offered, is the only default.
 */
export async function readNativeModelCatalog(input: {
  nativeVersion: string;
  request: (method: string, params: JsonValue) => Promise<JsonValue>;
}): Promise<ModelCatalog> {
  const models: ModelCatalog["models"] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < 20; page++) {
    const response = CodexModels.parse(
      await input.request("model/list", { cursor, limit: 100, includeHidden: false }),
    );
    models.push(
      ...response.data.map((model) => {
        const option: ModelCatalog["models"][number] = {
          id: model.model,
          name: model.displayName,
          description: model.description,
          isDefault: model.isDefault,
        };
        if (model.supportedReasoningEfforts?.length) {
          option.reasoning = {
            options: model.supportedReasoningEfforts.map((effort) => ({
              value: effort.reasoningEffort,
              description: effort.description,
            })),
          };
          if (model.defaultReasoningEffort) option.reasoning.default = model.defaultReasoningEffort;
        }
        return option;
      }),
    );
    if (!response.nextCursor) break;
    if (seen.has(response.nextCursor) || page === 19)
      throw new Error("Native model list could not be loaded completely");
    seen.add(response.nextCursor);
    cursor = response.nextCursor;
  }
  const unique = [...new Map(models.map((model) => [model.id, model])).values()];
  const preferred = unique.some((model) => model.id === PREFERRED_CODEX_MODEL);
  return ModelCatalogSchema.parse({
    models: preferred
      ? unique.map((model) => ({ ...model, isDefault: model.id === PREFERRED_CODEX_MODEL }))
      : unique,
    source: `codex · native API · ${input.nativeVersion}`,
    nativeVersion: input.nativeVersion,
    fetchedAt: new Date().toISOString(),
  });
}

const Reply = z.object({ id: z.number(), result: JsonValueSchema.optional() });
let cached: ModelCatalog | undefined;
let pending: Promise<ModelCatalog> | undefined;

async function discover() {
  const home = await mkdtemp(join(tmpdir(), "doable-codex-models-"));
  const child = spawn("codex", ["app-server"], {
    cwd: home,
    env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout });
  let id = 0;
  let receive: ((value: JsonValue) => void) | undefined;
  let fail: ((error: Error) => void) | undefined;
  const disconnected = () => fail?.(new Error("Codex model discovery disconnected"));
  child.on("error", disconnected);
  child.stdin.on("error", disconnected);
  child.once("close", disconnected);
  const timer = setTimeout(() => child.kill(), 20_000);
  lines.on("line", (line) => {
    try {
      if (line.length > 4 * 1024 * 1024) return;
      const frame = Reply.safeParse(JSON.parse(line));
      if (!frame.success || frame.data.id !== id) return;
      if (frame.data.result === undefined) fail?.(new Error("Codex rejected model discovery"));
      else receive?.(frame.data.result);
    } catch {
      fail?.(new Error("Invalid Codex model discovery response"));
    }
  });
  const request = (method: string, params: JsonValue) =>
    new Promise<JsonValue>((resolve, reject) => {
      receive = resolve;
      fail = reject;
      child.stdin.write(`${JSON.stringify({ id: ++id, method, params })}\n`);
    });
  try {
    const initialized = z.object({ userAgent: z.string() }).parse(
      await request("initialize", {
        clientInfo: { name: "doable", version: "1" },
      }),
    );
    const nativeVersion = z.string().parse(/^doable\/([^ ]+)/u.exec(initialized.userAgent)?.[1]);
    child.stdin.write('{"method":"initialized"}\n');
    return await readNativeModelCatalog({ nativeVersion, request });
  } finally {
    clearTimeout(timer);
    lines.close();
    child.kill();
    await rm(home, { recursive: true, force: true });
  }
}

let failedAt = 0;

export function getCodexModelCatalog() {
  if (cached && Date.now() - Date.parse(cached.fetchedAt) < 5 * 60_000)
    return Promise.resolve(cached);
  if (!pending) {
    pending = discover()
      .then((catalog) => (cached = catalog))
      .finally(() => (pending = undefined));
    pending.catch(() => (failedAt = Date.now()));
  }
  return pending;
}

/**
 * The last catalog read, even a stale one, without waiting: a send must not wait for discovery.
 * A missing or stale catalog is refreshed in the background, at most once a minute after a
 * failed discovery.
 */
export function peekCodexModelCatalog() {
  if (Date.now() - failedAt >= 60_000)
    getCodexModelCatalog().catch((error) =>
      console.error("Could not refresh the Codex model catalog", error),
    );
  return cached;
}

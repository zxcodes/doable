import { expect, spyOn, test } from "bun:test";

import type { JsonValue } from "@doable/protocol/contracts";

import { getCodexModelCatalog, readNativeModelCatalog } from "./codex-models.server";
import { chooseCodexModel, chooseModel, resolveModelChoice } from "./models.server";

const efforts = ["low", "medium", "high", "ultra"].map((reasoningEffort) => ({
  reasoningEffort,
  description: `${reasoningEffort} effort`,
}));
const native = (model: string, isDefault = false) => ({
  model,
  displayName: model.toUpperCase(),
  description: `${model} model`,
  isDefault,
  supportedReasoningEfforts: efforts,
  defaultReasoningEffort: "low",
});
// Production's `model/list` order on 2026-11-22: Codex's own default first.
const production = [
  native("gpt-6.1-sol", true),
  native("gpt-6-astra"),
  native("gpt-6-sol"),
  native("gpt-6-luna"),
  native("gpt-5.6-sol"),
  native("gpt-6.1-terra"),
  native("gpt-5.6-terra"),
  native("gpt-5.6-luna"),
  native("gpt-5.5"),
];
const catalogOf = (data: ReturnType<typeof native>[]) =>
  readNativeModelCatalog({
    nativeVersion: "0.200.0",
    request: async (): Promise<JsonValue> => ({ data, nextCursor: null }),
  });

test("the Codex catalog makes GPT-5.6-Sol its only default and keeps native order", async () => {
  const catalog = await catalogOf(production);
  expect(catalog.models.map((model) => model.id)).toEqual(production.map((model) => model.model));
  expect(catalog.models.filter((model) => model.isDefault).map((model) => model.id)).toEqual([
    "gpt-5.6-sol",
  ]);
  expect(catalog.models.find((model) => model.id === "gpt-5.6-sol")?.reasoning?.default).toBe(
    "low",
  );
});

test("a Codex catalog without GPT-5.6-Sol keeps its native default", async () => {
  const catalog = await catalogOf(production.filter((model) => model.model !== "gpt-5.6-sol"));
  expect(catalog.models.filter((model) => model.isDefault).map((model) => model.id)).toEqual([
    "gpt-6.1-sol",
  ]);
  expect(chooseModel(catalog, undefined, undefined)).toEqual({ model: "gpt-6.1-sol" });
});

test("a Codex send without a model runs GPT-5.6-Sol at its own effort; picks stay as chosen", async () => {
  const catalog = await catalogOf(production);
  expect(chooseModel(catalog, undefined, undefined)).toEqual({ model: "gpt-5.6-sol" });
  expect(chooseModel(catalog, "gpt-6.1-sol", undefined)).toEqual({ model: "gpt-6.1-sol" });
  expect(chooseModel(catalog, "gpt-5.5", "high")).toEqual({ model: "gpt-5.5", effort: "high" });
  expect(chooseModel(catalog, "gpt-5.5", "extreme")).toBeNull();
  expect(chooseModel(catalog, "gpt-9", undefined)).toBeNull();
  expect(chooseModel(catalog, undefined, "high")).toBeNull();
});

test("before any catalog is read, Codex sends run at once even while discovery fails", async () => {
  // No `codex` on PATH: the background refresh fails instead of starting a real app-server.
  const path = process.env.PATH;
  process.env.PATH = "/nonexistent";
  const logged = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    expect(await resolveModelChoice(undefined, undefined, "codex")).toEqual({
      model: "gpt-5.6-sol",
    });
    // A follow-up naming the stored model, or any explicit pick, goes through unchecked.
    expect(await resolveModelChoice("gpt-5.6-sol", undefined, "codex")).toEqual({
      model: "gpt-5.6-sol",
    });
    expect(await resolveModelChoice("gpt-5.5", "high", "codex")).toEqual({
      model: "gpt-5.5",
      effort: "high",
    });
    expect(await resolveModelChoice(undefined, undefined, "claude")).toEqual({});
    expect(await resolveModelChoice(undefined, "high", "codex")).toBeNull();
    // The sends did not wait for it, but a refresh started in the background and failed.
    expect(
      await getCodexModelCatalog().then(
        () => "loaded",
        () => "failed",
      ),
    ).toBe("failed");
    expect(await resolveModelChoice("gpt-5.6-sol", undefined, "codex")).toEqual({
      model: "gpt-5.6-sol",
    });
  } finally {
    process.env.PATH = path;
    logged.mockRestore();
  }
});

test("a stored GPT-5.6-Sol the catalog no longer offers falls back to the catalog default", async () => {
  const catalog = await catalogOf(production.filter((model) => model.model !== "gpt-5.6-sol"));
  expect(chooseCodexModel(catalog, "gpt-5.6-sol", undefined)).toEqual({ model: "gpt-6.1-sol" });
  expect(chooseCodexModel(catalog, "gpt-5.6-sol", "high")).toEqual({
    model: "gpt-6.1-sol",
    effort: "high",
  });
  expect(chooseCodexModel(catalog, "gpt-5.6-sol", "extreme")).toEqual({ model: "gpt-6.1-sol" });
  // An owner's own pick the catalog does not offer is still refused.
  expect(chooseCodexModel(catalog, "gpt-9", undefined)).toBeNull();
  expect(chooseCodexModel(await catalogOf(production), "gpt-5.6-sol", "ultra")).toEqual({
    model: "gpt-5.6-sol",
    effort: "ultra",
  });
});

import { ModelCatalogSchema, type ModelCatalog } from "@doable/protocol/models";
import { queryOptions } from "@tanstack/react-query";

import type { ProjectView } from "./model";

type Agent = ProjectView["agent"];

const agentNames = { claude: "Claude Code", codex: "Codex" } satisfies Record<Agent, string>;

export function effortDisplayName(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

async function readModels(agent: Agent) {
  const response = await fetch(`/api/models?agent=${agent}`);
  if (!response.ok) throw new Error(`Could not load ${agentNames[agent]} models.`);
  return ModelCatalogSchema.parse(await response.json());
}

/** An agent's native model catalog; it changes rarely, so it stays fresh for five minutes. */
export const modelCatalogQueryOptions = (agent: Agent) =>
  queryOptions({
    queryKey: ["models", agent],
    queryFn: () => readModels(agent),
    staleTime: 300_000,
  });

/**
 * A model's display name from its catalog, else a readable form of its id. No model names the
 * catalog's default, which the server runs (Codex sends omit the model).
 */
export function modelDisplayName(catalog: ModelCatalog | undefined, model: string | undefined) {
  const entry = catalog?.models.find((option) =>
    model === undefined ? option.isDefault : option.id === model,
  );
  return entry?.name ?? (!model || model === "default" ? "Default" : effortDisplayName(model));
}

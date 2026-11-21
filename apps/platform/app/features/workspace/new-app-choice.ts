import { createContext } from "react";

import type { ProjectView } from "./model";

export type AgentChoice = { agent: ProjectView["agent"]; model: string; effort?: string };

/** One agent's model and effort; without a model the agent uses its own default. */
export type ModelChoice = { model?: string; effort?: string };

/**
 * Claude and Codex, side by side: one app per agent from the same prompt. Each side keeps the
 * model last chosen for its agent.
 */
export type RaceChoice = { agent: "both" } & Partial<Record<ProjectView["agent"], ModelChoice>>;

export type NewAppChoice = AgentChoice | RaceChoice;

/** The race the picker starts from the current choice, carrying its model to its agent. */
export function raceFrom(choice: NewAppChoice | undefined): RaceChoice {
  if (!choice) return { agent: "both" };
  if (choice.agent === "both") return choice;
  const model = { model: choice.model, effort: choice.effort };
  return choice.agent === "claude"
    ? { agent: "both", claude: model }
    : { agent: "both", codex: model };
}

/**
 * The new-app page's agent and model choice. The page owns it so the launch can create the
 * app with the agent the composer's picker chose (or a race of both); an existing app's agent is
 * fixed.
 */
export const NewAppChoiceContext = createContext<{
  choice: NewAppChoice | undefined;
  setChoice: (choice: NewAppChoice) => void;
} | null>(null);

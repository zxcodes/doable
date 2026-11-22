import { createContext } from "react";

import type { ComposerSubmission } from "./chat";
import type { ProjectView } from "./model";

type Agent = ProjectView["agent"];

/** One agent's model and effort; without a model the agent uses its own default. */
export type ModelChoice = { model?: string; effort?: string };

export type AgentChoice = { agent: Agent } & ModelChoice;

/**
 * Claude and Codex, side by side: one app per agent from the same prompt. Each side keeps the
 * model last chosen for its agent.
 */
export type RaceChoice = { agent: "both" } & Partial<Record<Agent, ModelChoice>>;

export type NewAppChoice = AgentChoice | RaceChoice;

const noRace: RaceChoice = { agent: "both" };

/** A race with one side's model and effort replaced; the other side keeps its own. */
export function withSide(race: RaceChoice, side: Agent, pick: ModelChoice): RaceChoice {
  return side === "claude" ? { ...race, claude: pick } : { ...race, codex: pick };
}

/**
 * The sides a race would start with once this choice is made: a race is kept whole, a single
 * agent's pick becomes its own side's.
 */
export function rememberChoice(sides: RaceChoice, choice: NewAppChoice): RaceChoice {
  if (choice.agent === "both") return choice;
  return withSide(sides, choice.agent, { model: choice.model, effort: choice.effort });
}

/**
 * The race the picker starts from the current choice: each side's last pick, with the current
 * single-agent model carried to its own agent.
 */
export function raceFrom(choice: NewAppChoice | undefined, sides: RaceChoice = noRace): RaceChoice {
  return choice ? rememberChoice(sides, choice) : sides;
}

/**
 * Leaving a race for one agent: that agent keeps the model and effort its side had. Claude always
 * names a model (its alias is "default"); Codex without one runs its catalog's default.
 */
export function soloFrom(race: RaceChoice, agent: Agent): AgentChoice {
  const model = race[agent]?.model ?? (agent === "claude" ? "default" : undefined);
  return { agent, model, effort: race[agent]?.effort };
}

/**
 * The first message one side of a race receives: the shared prompt and attachments with that
 * side's own model and effort. Claude's model alias is "default"; Codex without a model runs its
 * catalog's default.
 */
export function raceOpening(
  submission: ComposerSubmission,
  race: RaceChoice,
  side: Agent,
): ComposerSubmission {
  return {
    ...submission,
    model: race[side]?.model ?? (side === "claude" ? "default" : undefined),
    effort: race[side]?.effort,
  };
}

/**
 * The new-app page's agent and model choice. The page owns it so the launch can create the
 * app with the agent the composer's picker chose (or a race of both); an existing app's agent is
 * fixed. `sides` is each agent's last pick, the race Both starts.
 */
export const NewAppChoiceContext = createContext<{
  choice: NewAppChoice | undefined;
  sides: RaceChoice;
  setChoice: (choice: NewAppChoice) => void;
} | null>(null);

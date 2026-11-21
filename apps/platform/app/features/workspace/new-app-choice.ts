import { createContext } from "react";

import type { ProjectView } from "./model";

export type AgentChoice = { agent: ProjectView["agent"]; model: string; effort?: string };

/**
 * The new-app page's agent and model choice. The page owns it so the launch can create the
 * app with the agent the composer's picker chose; an existing app's agent is fixed.
 */
export const NewAppChoiceContext = createContext<{
  choice: AgentChoice | undefined;
  setChoice: (choice: AgentChoice) => void;
} | null>(null);

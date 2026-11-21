import { createContext, useContext } from "react";

import type { ThreadSummary } from "./model";

export const ShellContext = createContext<{
  openThreads: () => void;
  tabs: ThreadSummary[];
  currentId?: string;
  closeTab: (id: string) => void;
  docks: Readonly<Record<string, boolean>>;
  setDock: (id: string, open: boolean) => void;
} | null>(null);

export function useWorkspaceShell() {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("WorkspaceShell is required");
  return shell;
}

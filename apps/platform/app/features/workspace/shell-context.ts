import { createContext, useContext } from "react";

export const stageTabs = ["preview", "files", "changes", "terminal"] as const;

/** What the stage shows for a thread; kept for the session while the owner moves between apps. */
export type StageView = {
  /** The stage is shown beside the chat (in place of it on phones). Hidden until opened. */
  open: boolean;
  /** The stage has opened itself for an app the agent exposed live; it does so once. */
  autoOpened: boolean;
  tab: (typeof stageTabs)[number];
  /** The file open in Code; empty shows the tree alone. */
  path: string;
  layout: "unified" | "split";
  /** The preview frame's width. */
  device: "desktop" | "phone";
  /** Counts requests to open the preview; the stage focuses Preview once for each. */
  previewRequest: number;
  focusedRequest: number;
};

export const initialStageView: StageView = {
  open: false,
  autoOpened: false,
  tab: "preview",
  path: "",
  layout: "unified",
  device: "desktop",
  previewRequest: 0,
  focusedRequest: 0,
};

export const ShellContext = createContext<{
  stageViews: Readonly<Record<string, StageView>>;
  setStageView: (id: string, update: (view: StageView) => StageView) => void;
} | null>(null);

export function useWorkspaceShell() {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("WorkspaceShell is required");
  return shell;
}

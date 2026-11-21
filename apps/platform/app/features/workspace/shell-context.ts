import { createContext, useContext } from "react";

/** Lets the thread bar open the sidebar sheet on phones. */
export const ShellContext = createContext<{ openThreads: () => void }>({ openThreads: () => {} });

export function useOpenThreads() {
  return useContext(ShellContext).openThreads;
}

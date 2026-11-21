import { useNavigate } from "@tanstack/react-router";
import { useState, type ComponentProps, type ReactNode } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

import type { ThreadSummary } from "../model";
import { ShellContext } from "../shell-context";

/**
 * Sidebar on the canvas, then one inset panel 8px from the edges (DESIGN.md "Shell"). On phones
 * the sidebar is a full-width sheet and the panel fills the screen.
 */
export function WorkspaceShell({
  sidebar,
  children,
}: {
  sidebar: Omit<ComponentProps<typeof AppSidebar>, "onNavigate">;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [docks, setDocks] = useState<Record<string, boolean>>({});
  const [visited, setVisited] = useState({
    current: sidebar.currentId,
    ids: sidebar.currentId ? [sidebar.currentId] : [],
  });
  const currentId = sidebar.currentId;
  if (currentId !== visited.current) {
    setVisited({
      current: currentId,
      ids:
        currentId && !visited.ids.includes(currentId) ? [...visited.ids, currentId] : visited.ids,
    });
  }
  const tabs = visited.ids.flatMap((id): ThreadSummary[] => {
    const thread = sidebar.threads.find((candidate) => candidate.id === id);
    return thread ? [thread] : [];
  });

  function closeTab(id: string) {
    const index = tabs.findIndex((tab) => tab.id === id);
    setVisited({ ...visited, ids: visited.ids.filter((candidate) => candidate !== id) });
    if (id !== currentId) return;
    const next = tabs[index + 1] ?? tabs[index - 1];
    void (next
      ? navigate({ to: "/p/$projectId", params: { projectId: next.id } })
      : navigate({ to: "/" }));
  }

  return (
    <ShellContext
      value={{
        openThreads: () => setThreadsOpen(true),
        tabs,
        currentId,
        closeTab,
        docks,
        setDock: (id, open) =>
          setDocks((previous) =>
            (previous[id] ?? false) === open ? previous : { ...previous, [id]: open },
          ),
      }}
    >
      <div className="flex h-dvh min-h-0 bg-background text-foreground">
        <div className="flex w-sidebar flex-none max-md:hidden">
          <AppSidebar {...sidebar} />
        </div>
        <main className="flex min-w-0 flex-1 overflow-hidden bg-panel md:my-2 md:mr-2 md:rounded-2xl md:shadow-panel">
          {children}
        </main>
        <Sheet open={threadsOpen} onOpenChange={setThreadsOpen}>
          <SheetContent>
            <SheetTitle className="sr-only">Threads</SheetTitle>
            <AppSidebar {...sidebar} onNavigate={() => setThreadsOpen(false)} />
          </SheetContent>
        </Sheet>
      </div>
    </ShellContext>
  );
}

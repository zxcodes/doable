import { useState, type ComponentProps, type ReactNode } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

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
  const [threadsOpen, setThreadsOpen] = useState(false);
  return (
    <ShellContext value={{ openThreads: () => setThreadsOpen(true) }}>
      <div className="flex h-dvh min-h-0 bg-background text-foreground">
        <div className="flex w-sidebar flex-none max-md:hidden">
          <AppSidebar {...sidebar} />
        </div>
        <main className="flex min-w-0 flex-1 overflow-hidden bg-panel md:my-2 md:mr-2 md:rounded-panel md:shadow-panel">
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

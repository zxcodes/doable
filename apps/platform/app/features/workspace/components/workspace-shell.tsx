import { useState, type ComponentProps, type ReactNode } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { MAIN_CONTENT_ID } from "@/components/main-content";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useVisualViewport } from "@/hooks/use-visual-viewport";

import { initialStageView, ShellContext, type StageView } from "../shell-context";

type SidebarProps = Omit<ComponentProps<typeof AppSidebar>, "variant" | "collapsible">;

/**
 * Sidebar on the canvas, then one inset panel 8px from the edges (DESIGN.md "Surfaces"). On
 * phones the sidebar is a floating sheet and the panel fills the visible viewport, so the
 * keyboard never covers the composer.
 */
export function WorkspaceShell({
  sidebar,
  children,
}: {
  sidebar: SidebarProps;
  children: ReactNode;
}) {
  useVisualViewport();
  return (
    <SidebarProvider className="h-app-viewport min-h-0 overflow-hidden bg-background text-foreground">
      <WorkspacePanel sidebar={sidebar}>{children}</WorkspacePanel>
    </SidebarProvider>
  );
}

/** Per-thread stage state lives here, so it outlasts moving between apps in the session. */
function WorkspacePanel({ sidebar, children }: { sidebar: SidebarProps; children: ReactNode }) {
  const [stageViews, setStageViews] = useState<Record<string, StageView>>({});
  return (
    <ShellContext
      value={{
        stageViews,
        // An update that returns the same view changes nothing, so effects may call it freely.
        setStageView: (id, update) =>
          setStageViews((previous) => {
            const current = previous[id] ?? initialStageView;
            const next = update(current);
            return next === current ? previous : { ...previous, [id]: next };
          }),
      }}
    >
      <AppSidebar {...sidebar} variant="inset" collapsible="offcanvas" />
      <SidebarInset id={MAIN_CONTENT_ID} className="min-h-0 flex-row overflow-hidden">
        {children}
      </SidebarInset>
    </ShellContext>
  );
}

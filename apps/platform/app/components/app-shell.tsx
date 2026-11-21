import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/brand-mark";
import { MAIN_CONTENT_ID } from "@/components/main-content";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useVisualViewport } from "@/hooks/use-visual-viewport";

export function AppShell({ children }: { children: ReactNode }) {
  useVisualViewport();
  return (
    <div className="h-app-viewport overflow-hidden bg-background text-foreground md:p-2">
      <div className="flex h-full flex-col overflow-hidden bg-panel md:rounded-2xl md:shadow-panel">
        <header className="shrink-0">
          <div className="mx-auto flex h-(--header-height) max-w-360 items-center justify-between gap-6 px-5 lg:px-8">
            <div className="flex min-w-0 items-center">
              <Link
                to="/"
                className="flex items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <BrandMark />
                <span className="font-semibold">Doable</span>
              </Link>
            </div>
          </div>
        </header>
        <main id={MAIN_CONTENT_ID} className="min-h-0 flex-1 overflow-y-auto">
          {/* Public pages render shared transcript components whose actions use tooltips;
              the workspace provides its own provider in the authenticated layout. */}
          <TooltipProvider>{children}</TooltipProvider>
        </main>
      </div>
    </div>
  );
}

import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet, useParams } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";
import { toast } from "sonner";

import type { SidebarError } from "@/components/app-sidebar";
import { WorkspaceShell } from "@/features/workspace/components/workspace-shell";
import { projectsQueryOptions } from "@/features/workspace/queries";

export const Route = createFileRoute("/_authenticated/_workspace")({
  loader: ({ context }) => {
    // Non-blocking: the sidebar fills in while the page loads.
    void context.queryClient.prefetchQuery(projectsQueryOptions());
  },
  component: WorkspaceLayout,
});

/** A failed list load toasts with Retry until it recovers. */
function useRetryToast(id: string, error: SidebarError | null) {
  const message = error?.message ?? null;
  const retry = useEffectEvent(() => error?.onRetry());
  useEffect(() => {
    if (!message) return;
    toast.error(message, {
      id,
      duration: Number.POSITIVE_INFINITY,
      action: { label: "Retry", onClick: () => retry() },
    });
    return () => {
      toast.dismiss(id);
    };
  }, [id, message]);
}

function WorkspaceLayout() {
  const { session } = Route.useRouteContext();
  const projects = useQuery({ ...projectsQueryOptions(), refetchInterval: 3000 });
  const { projectId, raceId } = useParams({ strict: false });
  const error: SidebarError | null = projects.isError
    ? {
        message: "Couldn't refresh the app list.",
        onRetry: () => void projects.refetch(),
      }
    : null;
  useRetryToast("sidebar-list", error);
  return (
    <WorkspaceShell
      sidebar={{
        threads: projects.data ?? [],
        loading: projects.isPending,
        error,
        currentId: raceId ?? projectId,
        owner: { name: session.name, email: session.email, image: session.image },
        // Rows are grouped by day against when the list was read, so server and client agree.
        now: projects.dataUpdatedAt,
      }}
    >
      <Outlet />
    </WorkspaceShell>
  );
}

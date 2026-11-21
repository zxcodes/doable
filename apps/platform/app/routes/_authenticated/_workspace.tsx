import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet, useParams } from "@tanstack/react-router";

import { WorkspaceShell } from "@/features/workspace/components/workspace-shell";
import { projectsQueryOptions } from "@/features/workspace/queries";

export const Route = createFileRoute("/_authenticated/_workspace")({
  loader: ({ context }) => {
    // Non-blocking: the sidebar fills in while the page loads.
    void context.queryClient.prefetchQuery(projectsQueryOptions());
  },
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const { session } = Route.useRouteContext();
  const projects = useQuery({ ...projectsQueryOptions(), refetchInterval: 3000 });
  const { projectId } = useParams({ strict: false });
  return (
    <WorkspaceShell
      sidebar={{
        threads: projects.data ?? [],
        currentId: projectId,
        draft: !projectId,
        owner: { name: session.name, image: session.image },
        // Ages are relative to when the list was read, so server and client render the same.
        now: projects.dataUpdatedAt,
      }}
    >
      <Outlet />
    </WorkspaceShell>
  );
}

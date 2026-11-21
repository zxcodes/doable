import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { sessionQueryOptions } from "@/features/workspace/queries";

export const Route = createFileRoute("/_authenticated")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions());
    // An account not on the allowlist sees the blocked card on /sign-in; no workspace loader runs.
    if (!session?.enabled) throw redirect({ to: "/sign-in" });
    return { session };
  },
  component: Outlet,
});

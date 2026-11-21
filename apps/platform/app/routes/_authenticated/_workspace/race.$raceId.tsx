import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { z } from "zod";

import { RaceSkeleton } from "@/components/route-skeletons";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { AppHeader } from "@/features/workspace/components/app-header";
import { RaceView } from "@/features/workspace/components/race-view";
import { projectQueryOptions, raceQueryOptions } from "@/features/workspace/queries";
import { raceSides } from "@/features/workspace/race";

export const Route = createFileRoute("/_authenticated/_workspace/race/$raceId")({
  loader: async ({ context, params }) => {
    // A malformed id is a missing race, not a failed load.
    if (!z.uuid().safeParse(params.raceId).success) throw notFound();
    const race = await context.queryClient.ensureQueryData(raceQueryOptions(params.raceId));
    if (!race) throw notFound();
    await Promise.all(
      raceSides.map((side) => context.queryClient.ensureQueryData(projectQueryOptions(race[side]))),
    );
  },
  component: RacePage,
  pendingComponent: RaceSkeleton,
  errorComponent: RaceLoadError,
  notFoundComponent: RaceMissing,
});

/** The panel when the race cannot be shown: the bar (sidebar toggle) above a recovery state. */
function RaceRecovery({ children }: { children: ReactNode }) {
  return (
    <section aria-label="Race" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

function RaceLoadError() {
  const router = useRouter();
  return (
    <RaceRecovery>
      <Empty role="alert">
        <EmptyHeader>
          <EmptyDescription>Couldn't open this race.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={() => void router.invalidate()}>
            Retry
          </Button>
        </EmptyContent>
      </Empty>
    </RaceRecovery>
  );
}

function RaceMissing() {
  return (
    <RaceRecovery>
      <Empty role="alert">
        <EmptyHeader>
          <EmptyDescription>
            This race has ended or is no longer accessible. The app you kept is in the sidebar.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline">
            <Link to="/">New app</Link>
          </Button>
        </EmptyContent>
      </Empty>
    </RaceRecovery>
  );
}

function RacePage() {
  const { raceId } = Route.useParams();
  const { data: race } = useSuspenseQuery(raceQueryOptions(raceId));
  if (!race) throw notFound();
  return <RaceView key={raceId} race={race} />;
}

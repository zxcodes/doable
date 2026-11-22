import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound, useRouter, useSearch } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { z } from "zod";

import { RaceSkeleton, VoiceSkeleton } from "@/components/route-skeletons";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { useVoicePreference, VOICE_MODE_KEY } from "@/features/voice/voice-session";
import { AppHeader } from "@/features/workspace/components/app-header";
import { RaceView, RaceVoiceView, type RacePicks } from "@/features/workspace/components/race-view";
import { projectQueryOptions, raceQueryOptions } from "@/features/workspace/queries";
import { raceSides } from "@/features/workspace/race";

/** `?voice=true` shows the race as voice mode's one screen instead of the lanes. */
const raceSearch = z.object({ voice: z.boolean().optional().catch(undefined) });

export const Route = createFileRoute("/_authenticated/_workspace/race/$raceId")({
  validateSearch: raceSearch,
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
  pendingComponent: RacePending,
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

function RacePending() {
  const voice = useSearch({ strict: false, select: (search) => search.voice === true });
  return voice ? <VoiceSkeleton /> : <RaceSkeleton />;
}

function RacePage() {
  const { raceId } = Route.useParams();
  const { voice } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [, setVoiceMode] = useVoicePreference(VOICE_MODE_KEY);
  const { data: race } = useSuspenseQuery(raceQueryOptions(raceId));
  // Each side's model picked on its lane, kept here so typing and voice mode send with the same
  // picks; another race starts without any.
  const [picked, setPicked] = useState<{ raceId: string; picks: RacePicks }>({
    raceId,
    picks: {},
  });
  const picks = picked.raceId === raceId ? picked.picks : {};
  if (!race) throw notFound();
  if (!voice)
    return (
      <RaceView
        key={raceId}
        race={race}
        picks={picks}
        onPick={(side, choice) => setPicked({ raceId, picks: { ...picks, [side]: choice } })}
      />
    );
  const leave = () => void navigate({ search: (search) => ({ ...search, voice: undefined }) });
  return (
    <RaceVoiceView
      key={raceId}
      race={race}
      picks={picks}
      onEnd={() => {
        setVoiceMode(false);
        leave();
      }}
      onTypeInstead={leave}
    />
  );
}

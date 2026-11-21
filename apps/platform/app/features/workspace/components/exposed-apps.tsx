import { AppWindowIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { Button } from "@/components/ui/button";

import { TranscriptCard } from "./transcript-card";

/**
 * An app the agent exposed, as a transcript card (DESIGN.md "Transcript cards"): its name and
 * whether it is live, and the one action that opens it in Preview. `running` is the cached
 * preview read; unknown reads as live, as the agent reported it.
 */
export function ExposedApps({
  apps,
  running,
  onPreview,
}: {
  apps: { index: number; title: string }[];
  running?: boolean;
  onPreview: () => void;
}) {
  const stopped = running === false;
  return (
    <section className="mt-3 flex flex-col gap-2" aria-label="Apps in Preview">
      {apps.map((app) => (
        <TranscriptCard
          key={app.index}
          mark={
            <HugeiconsIcon
              icon={AppWindowIcon}
              strokeWidth={1.75}
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
          }
          title={app.title}
          status={stopped ? undefined : { tone: "success", label: "Live" }}
          detail={stopped ? "Stopped" : "Running in Preview"}
          action={
            <Button type="button" size="xs" variant="outline" onClick={onPreview}>
              Open Preview
            </Button>
          }
        />
      ))}
    </section>
  );
}

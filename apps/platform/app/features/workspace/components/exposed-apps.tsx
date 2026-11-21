import { Button } from "@/components/ui/button";

import { TranscriptCard } from "./transcript-card";

/** An app the agent exposed, as a transcript card whose one action opens it in Preview. */
export function ExposedApps({
  apps,
  onPreview,
}: {
  apps: { index: number; port: number; title: string }[];
  onPreview: () => void;
}) {
  return (
    <section className="flex flex-col gap-2" aria-label="Exposed apps">
      {apps.map((app) => (
        <TranscriptCard
          key={app.index}
          title={app.title}
          detail={`Port ${app.port}`}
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

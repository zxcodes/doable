import { StopIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

import { hushReplies, READ_ALOUD_KEY, useVoicePreference } from "../voice-session";

/**
 * Voice mode's one screen (DESIGN.md "Voice mode"): the orb, the headline, the caption stream and
 * the controls, each in a slot of fixed height. The live view and its pending screen both use it,
 * so the orb sits in the same place through a navigation and the next one continues it.
 */
export function VoiceStage({
  orb,
  headline,
  captions,
  controls,
  previews = false,
  inert = false,
  children,
}: {
  /** The orb, with anything floating beside it. */
  orb: ReactNode;
  headline?: ReactNode;
  captions?: ReactNode;
  controls: ReactNode;
  /** Phones show preview cards as a bottom row: the content keeps clear of it. */
  previews?: boolean;
  /** A pending screen: everything shows, nothing takes input. */
  inert?: boolean;
  /** Overlays (the preview, a confirmation): placed by themselves. */
  children?: ReactNode;
}) {
  // The column scrolls rather than clips when a short screen cannot fit it; the orb and the
  // caption space shrink with the viewport's height first (DESIGN.md "Voice mode").
  return (
    <div inert={inert} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        data-previews={previews ? "" : undefined}
        className="flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-x-hidden overflow-y-auto px-5 pt-2 pb-7 data-previews:max-md:pb-28"
      >
        <div className="relative flex shrink-0 justify-center">{orb}</div>
        <div className="mt-4 flex h-8 w-full max-w-120 shrink-0 items-start justify-center md:mt-6">
          {headline}
        </div>
        <div className="mt-2 flex h-[min(11rem,26svh)] w-full max-w-150 shrink-0 flex-col max-md:h-[min(9.5rem,22svh)]">
          {captions}
        </div>
        <div className="mt-4 flex h-21 shrink-0 flex-col items-center gap-4 max-md:h-24 max-md:gap-2 md:mt-6">
          {controls}
        </div>
      </div>
      {children}
    </div>
  );
}

/** Try again or Stop when they apply, End voice mode, then Read replies aloud and Type instead. */
export function VoiceControls({
  retry = false,
  working = false,
  stopping = false,
  picker,
  onRetry,
  onStop,
  onEnd,
  onTypeInstead,
}: {
  /** Try again applies (a failure, or a held sentence). */
  retry?: boolean;
  working?: boolean;
  stopping?: boolean;
  picker?: ReactNode;
  onRetry?: () => void;
  onStop?: () => void;
  /** Absent on the pending screen, where nothing takes input. */
  onEnd?: () => void;
  onTypeInstead?: () => void;
}) {
  const [readAloud, setReadAloud] = useVoicePreference(READ_ALOUD_KEY);
  const readAloudId = useId();
  return (
    <>
      <div className="flex h-9 items-center justify-center gap-2 max-md:h-11">
        {retry ? (
          <Button onClick={onRetry}>Try again</Button>
        ) : working && onStop ? (
          <Button variant="outline" disabled={stopping} onClick={onStop}>
            <HugeiconsIcon icon={StopIcon} strokeWidth={1.75} data-icon="inline-start" />
            Stop
          </Button>
        ) : null}
        <Button variant="outline" onClick={onEnd}>
          End voice mode
        </Button>
      </div>
      {/* On phones the new-app picker takes its own row under these, below the orb's fixed
          layout, instead of wrapping them. */}
      <div className="flex min-h-8 flex-wrap items-center justify-center gap-x-5 gap-y-2 max-md:min-h-11 md:flex-nowrap">
        {picker ? (
          <div className="flex justify-center max-md:order-last max-md:basis-full">{picker}</div>
        ) : null}
        <Label htmlFor={readAloudId}>
          <Switch
            id={readAloudId}
            size="sm"
            checked={readAloud}
            onCheckedChange={(checked) => {
              if (!checked) hushReplies();
              setReadAloud(checked);
            }}
          />
          Read replies aloud
        </Label>
        <Button variant="ghost" size="sm" onClick={onTypeInstead}>
          Type instead
        </Button>
      </div>
    </>
  );
}

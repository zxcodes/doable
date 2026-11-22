import {
  AlertCircleIcon,
  Cancel01Icon,
  Clock01Icon,
  StopIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useId, useLayoutEffect, useReducer, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Shimmer } from "@/components/ui/shimmer";
import { Switch } from "@/components/ui/switch";
import { ToolStepTitle } from "@/components/ui/trace";
import { DeliveryState, type Delivery } from "@/features/workspace/components/transcript";
import { LivePreview } from "@/features/workspace/components/workbench";
import { raceAgentNames } from "@/features/workspace/race";
import { stepCategoryIcons, stepPresentation } from "@/features/workspace/step-presentation";
import { toolActivityCategory, toolActivityStatus } from "@/features/workspace/turn-steps";
import { workbenchQueries } from "@/features/workspace/workbench.queries";
import { useIsMobile } from "@/hooks/use-mobile";

import type { OrbAgent } from "../orb-motion";
import {
  captionWords,
  conversationWorld,
  handoffSettled,
  headlineWaiting,
  initialVoiceLoop,
  isPreviewRequest,
  shouldListen,
  voiceCaptions,
  voiceHeadline,
  voiceLoop,
  voiceOrbState,
  type VoiceCaption,
  type VoiceLane,
  type VoiceWorld,
} from "../voice-mode";
import {
  hushReplies,
  READ_ALOUD_KEY,
  useReadAloud,
  useSpaceToggle,
  useUserActivation,
  useVoiceListener,
  useVoicePreference,
} from "../voice-session";
import { VoiceOrb } from "./voice-orb";

type Agent = VoiceLane["agent"];

/** An app the agent exposed, for the floating preview card. */
export type VoicePreview = { projectId: string; title: string; agent: Agent };

/** A send this page still owns: in flight, failed, or a first message not yet confirmed. */
export type VoiceDelivery = { agent?: Agent; delivery: Delivery };

const outcomeLines = {
  stopped: { icon: StopIcon, text: "Stopped" },
  failed: { icon: AlertCircleIcon, text: "Turn failed" },
  limited: { icon: AlertCircleIcon, text: "Provider limit reached" },
} as const;

function AgentLabel({ agent }: { agent?: Agent }) {
  if (!agent) return null;
  return <span className="shrink-0 text-xs text-faint-foreground">{raceAgentNames[agent]}</span>;
}

/** A tool step as one quiet line: its icon, then a tick once it is done. */
function StepLine({ caption }: { caption: Extract<VoiceCaption, { kind: "step" }> }) {
  const { item } = caption;
  const status = toolActivityStatus(item);
  const { verb, target } = stepPresentation(item);
  const icon =
    status === "running"
      ? stepCategoryIcons[toolActivityCategory(item)]
      : status === "failed"
        ? Cancel01Icon
        : status === "completed"
          ? Tick02Icon
          : StopIcon;
  return (
    <span className="inline-flex max-w-full min-w-0 items-center justify-center gap-2 text-ui text-muted-foreground">
      <AgentLabel agent={caption.agent} />
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      <ToolStepTitle
        verb={verb}
        target={target}
        running={status === "running"}
        title={target ? `${verb} ${target}` : verb}
      />
    </span>
  );
}

/** The reply, word by word: each word fades in once, as it arrives. */
function ReplyLine({ caption }: { caption: Extract<VoiceCaption, { kind: "reply" }> }) {
  return (
    <span className="text-lg font-medium text-balance text-foreground">
      {caption.agent ? (
        <>
          <AgentLabel agent={caption.agent} />{" "}
        </>
      ) : null}
      {captionWords(caption.text).map(({ at, word }) => (
        <span key={at} data-slot="voice-word">
          {at ? " " : ""}
          {word}
        </span>
      ))}
    </span>
  );
}

function CaptionLine({ caption }: { caption: VoiceCaption }) {
  switch (caption.kind) {
    case "user":
      return <span className="text-sm text-balance">{caption.text}</span>;
    case "reply":
      return <ReplyLine caption={caption} />;
    case "step":
      return <StepLine caption={caption} />;
    case "outcome": {
      const line = outcomeLines[caption.status];
      return (
        <span className="inline-flex items-center justify-center gap-2 text-ui text-muted-foreground">
          <AgentLabel agent={caption.agent} />
          <HugeiconsIcon icon={line.icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          {line.text}
        </span>
      );
    }
    case "queued":
      return (
        <span className="inline-flex max-w-full min-w-0 items-center justify-center gap-2 text-ui text-muted-foreground">
          <HugeiconsIcon
            icon={Clock01Icon}
            strokeWidth={1.75}
            aria-hidden
            className="size-3.5 shrink-0"
          />
          <span className="shrink-0">Queued</span>
          <span className="min-w-0 truncate">“{caption.text}”</span>
        </span>
      );
  }
}

/**
 * The conversation as captions under the orb. Lines start under it and, once the space is full,
 * older ones glide up and fade; the newest few stay.
 */
function CaptionStream({
  captions,
  deliveries,
}: {
  captions: readonly VoiceCaption[];
  deliveries: readonly VoiceDelivery[];
}) {
  const stream = useRef<HTMLDivElement>(null);
  // Layout is an external system: fade the top edge only once lines overflow it.
  useLayoutEffect(() => {
    const element = stream.current;
    if (!element) return;
    const measure = () =>
      element.toggleAttribute("data-full", element.scrollHeight > element.clientHeight + 6);
    measure();
    element.addEventListener("animationend", measure);
    return () => element.removeEventListener("animationend", measure);
  });
  const failed = deliveries.filter(({ delivery }) => delivery.state !== "sending");
  return (
    <div className="flex h-42 w-full max-w-150 shrink-0 flex-col max-md:h-38">
      <div
        ref={stream}
        role="log"
        aria-label="Conversation"
        aria-live="off"
        data-slot="voice-captions"
        className="flex max-h-full min-h-0 flex-col items-center justify-end gap-0 overflow-hidden text-center"
      >
        {captions.map((caption, index) => (
          <div
            key={caption.key}
            data-slot="voice-caption"
            data-kind={caption.kind}
            data-age={Math.min(3, captions.length - 1 - index)}
            className="flex max-w-full min-w-0 flex-col items-center"
          >
            <div className="flex max-w-full min-w-0 flex-col items-center gap-1 overflow-hidden py-1">
              <CaptionLine caption={caption} />
              {caption.key === "delivery"
                ? failed.map(({ agent, delivery }) => (
                    <span key={agent ?? "only"} className="flex items-center gap-1">
                      <AgentLabel agent={agent} />
                      <DeliveryState delivery={delivery} />
                    </span>
                  ))
                : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function previewSandbox(address: URL) {
  // The separate loopback hostname keeps the preview's scripts away from Doable's cookies.
  return address.hostname === window.location.hostname
    ? "allow-scripts allow-forms"
    : "allow-scripts allow-forms allow-same-origin";
}

/**
 * The exposed app as a small floating card: a live, scaled and inert view of the running preview,
 * its name and "Tap to open". A bottom row on phones.
 */
function PreviewCard({
  preview,
  labelled,
  onOpen,
}: {
  preview: VoicePreview;
  /** A race names whose app each card is. */
  labelled: boolean;
  onOpen: () => void;
}) {
  const query = useQuery(workbenchQueries.preview(preview.projectId));
  const url = query.data?.url;
  if (!url) return null;
  const address = new URL(url);
  return (
    <div
      data-slot="voice-preview-card"
      className="relative flex flex-col gap-2 rounded-panel bg-card p-2 text-card-foreground shadow-raised max-md:flex-row max-md:items-center max-md:gap-3"
    >
      <span data-slot="voice-preview-thumb" aria-hidden>
        <iframe
          title={`${preview.title} thumbnail`}
          src={url}
          sandbox={previewSandbox(address)}
          referrerPolicy="no-referrer"
          loading="lazy"
          tabIndex={-1}
          inert
        />
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-xs">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current text-success" />
        {labelled ? <AgentLabel agent={preview.agent} /> : null}
        <span className="min-w-0 truncate font-medium text-foreground">{preview.title}</span>
        <span className="text-muted-foreground md:ml-auto max-md:basis-full max-md:pl-3.5">
          Tap to open
        </span>
      </span>
      <button
        type="button"
        data-slot="voice-preview-open"
        aria-label={`Open the preview of ${preview.title}`}
        onClick={onOpen}
        className="absolute inset-0 rounded-panel outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      />
    </div>
  );
}

/** The real preview, large: a dialog on desktop, a sheet on phones. */
function PreviewOverlay({
  preview,
  mobile,
  onClose,
}: {
  preview: VoicePreview | undefined;
  mobile: boolean;
  onClose: () => void;
}) {
  const query = useQuery(workbenchQueries.preview(preview?.projectId ?? "", !!preview));
  const url = query.data?.url;
  const address = url ? new URL(url) : undefined;
  const title = preview?.title ?? "Preview";
  const body =
    url && address ? (
      <LivePreview
        key={`${address.origin}${address.pathname}`}
        url={url}
        address={address}
        device="desktop"
        reloads={0}
      />
    ) : (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No preview yet</EmptyTitle>
          <EmptyDescription>
            Ask for the app to be built or run. It opens here when it’s ready.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const header = (
    <span className="flex min-w-0 items-center gap-2 pr-10">
      <span className="truncate text-sm font-medium text-foreground">{title}</span>
      {address ? (
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
          {address.host}
        </span>
      ) : null}
    </span>
  );
  if (mobile)
    return (
      <Sheet open={!!preview} onOpenChange={(open) => !open && onClose()}>
        <SheetContent side="bottom" className="gap-0 overflow-hidden data-[side=bottom]:h-[88dvh]">
          <div className="flex h-(--header-height) shrink-0 items-center border-b px-4">
            <SheetTitle asChild>{header}</SheetTitle>
          </div>
          <SheetDescription className="sr-only">The running app</SheetDescription>
          {body}
        </SheetContent>
      </Sheet>
    );
  return (
    <Dialog open={!!preview} onOpenChange={(open) => !open && onClose()}>
      <DialogContent variant="workspace">
        <div className="flex h-(--header-height) shrink-0 items-center border-b px-4">
          <DialogTitle asChild>{header}</DialogTitle>
        </div>
        <DialogDescription className="sr-only">The running app</DialogDescription>
        {body}
      </DialogContent>
    </Dialog>
  );
}

/** The journal's captions, then a send this page still owns (in flight or failed). */
function streamCaptions(lanes: readonly VoiceLane[], deliveries: readonly VoiceDelivery[]) {
  const pending = deliveries.find(({ delivery }) => delivery.state === "sending") ?? deliveries[0];
  const captions = voiceCaptions(lanes);
  if (!pending) return captions;
  return [
    ...captions,
    { kind: "user", key: "delivery", text: pending.delivery.prompt } satisfies VoiceCaption,
  ].slice(-6);
}

/** Try again or Stop when they apply, End voice mode, then Read replies aloud and Type instead. */
function VoiceControls({
  failed,
  working,
  stopping,
  onRetry,
  onStop,
  onEnd,
  onTypeInstead,
}: {
  failed: boolean;
  working: boolean;
  stopping: boolean;
  onRetry: () => void;
  onStop?: () => void;
  onEnd: () => void;
  onTypeInstead: () => void;
}) {
  const [readAloud, setReadAloud] = useVoicePreference(READ_ALOUD_KEY);
  const readAloudId = useId();
  return (
    <>
      <div className="mt-4 flex h-9 items-center justify-center gap-2">
        {failed ? (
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
      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4.5 gap-y-2">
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
        <Button variant="link" size="inline" onClick={onTypeInstead}>
          Type instead
        </Button>
      </div>
    </>
  );
}

/**
 * Voice mode (DESIGN.md "Voice"): one screen for the whole conversation. The orb listens
 * hands-free, the sentence is written down and sent as a normal message, the agent's reply and
 * tool steps run as captions, and when the turn ends it listens again. Server data comes in
 * through props from the page's own queries and mutations.
 */
export function VoiceModeView({
  agent,
  lanes,
  deliveries = [],
  connected,
  starting = false,
  previews = [],
  stopping = false,
  onSend,
  onStop,
  onEnd,
  onTypeInstead,
}: {
  /** Whose colours the orb takes while it builds. */
  agent: OrbAgent;
  /** Each side's journal: none on the new-app page, two in a race. */
  lanes: readonly VoiceLane[];
  deliveries?: readonly VoiceDelivery[];
  /** The conversation can take a message. */
  connected: boolean;
  starting?: boolean;
  previews?: readonly VoicePreview[];
  stopping?: boolean;
  /** Sends a sentence; absent while nothing can take one. */
  onSend?: (text: string) => void;
  /** Interrupts the running turn; absent while it cannot. */
  onStop?: () => void;
  onEnd: () => void;
  onTypeInstead: () => void;
}) {
  const [loop, dispatch] = useReducer(voiceLoop, initialVoiceLoop);
  const [readAloud] = useVoicePreference(READ_ALOUD_KEY);
  const reader = useReadAloud(readAloud, lanes, lanes.length > 1);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const mobile = useIsMobile();
  const activated = useUserActivation();
  const world = conversationWorld(lanes, deliveries, {
    connected,
    starting,
    speaking: reader.speaking,
    activated,
  });

  function heard(raw: string) {
    const text = raw.trim();
    if (!text) return dispatch({ type: "no-speech" });
    const preview = previews[0];
    if (preview && isPreviewRequest(text)) return setPreviewId(preview.projectId);
    if (!onSend) return dispatch({ type: "send-unavailable", text });
    dispatch({ type: "handoff" });
    onSend(text);
  }
  const listener = useVoiceListener({
    canListen: (recorder) => shouldListen(loop, { ...world, recorder }),
    onText: heard,
    onNoSpeech: () => dispatch({ type: "no-speech" }),
    onFailure: (failure) =>
      dispatch({ type: failure === "microphone" ? "microphone-failed" : "transcription-failed" }),
  });
  const state: VoiceWorld = { ...world, recorder: listener.recorder };
  // Adjusting state while rendering: the handoff ends once the send shows on the page.
  if (handoffSettled(loop, state)) dispatch({ type: "settled" });

  function toggle() {
    // Before any gesture, the tap itself is what lets listening start.
    if (!activated) return;
    if (loop.phase !== "paused" && loop.phase !== "failed") {
      listener.cancel();
      hushReplies();
    }
    dispatch({ type: "toggle" });
  }
  function retry() {
    if (loop.phase === "failed" && loop.reason === "send" && loop.text && onSend) {
      dispatch({ type: "handoff" });
      onSend(loop.text);
    } else dispatch({ type: "retry" });
  }
  function leave(then: () => void) {
    listener.cancel();
    hushReplies();
    then();
  }
  useSpaceToggle(previewId === null, toggle);

  const shownPreview = previews.find((preview) => preview.projectId === previewId);
  // One card per exposed app: floating beside the orb on desktop, a bottom row on phones.
  const cards = previews.map((preview) => (
    <PreviewCard
      key={preview.projectId}
      preview={preview}
      labelled={previews.length > 1}
      onOpen={() => setPreviewId(preview.projectId)}
    />
  ));

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-5 pt-2 pb-7 data-previews:max-md:pb-28"
      data-previews={previews.length ? "" : undefined}
    >
      <div className="relative flex shrink-0 justify-center" data-voice-orb>
        <VoiceOrb
          state={voiceOrbState(loop, state)}
          agent={agent}
          meter={listener.meter}
          label={loop.phase === "paused" ? "Resume listening" : "Pause listening"}
          onClick={toggle}
        />
        {/* Desktop: the card floats right of the orb; a race puts Claude's left, as its lanes do. */}
        {!mobile && cards.length > 1 ? (
          <div className="absolute top-0 right-full mr-8 w-54 xl:mr-16">{cards[0]}</div>
        ) : null}
        {!mobile && cards.length ? (
          <div className="absolute top-0 left-full ml-8 w-54 xl:ml-16">{cards.at(-1)}</div>
        ) : null}
      </div>
      <p
        aria-live="polite"
        data-failed={loop.phase === "failed" ? "" : undefined}
        className="mt-1 min-h-4.5 max-w-120 text-center text-xs text-muted-foreground data-failed:text-foreground"
      >
        {headlineWaiting(loop, state) ? (
          <Shimmer>{voiceHeadline(loop, state, agent)}</Shimmer>
        ) : (
          voiceHeadline(loop, state, agent)
        )}
      </p>
      <div className="mt-2.5 flex w-full justify-center">
        <CaptionStream captions={streamCaptions(lanes, deliveries)} deliveries={deliveries} />
      </div>
      <VoiceControls
        failed={loop.phase === "failed"}
        working={world.working}
        stopping={stopping}
        onRetry={retry}
        onStop={
          onStop &&
          (() => {
            hushReplies();
            dispatch({ type: "stop" });
            onStop();
          })
        }
        onEnd={() => leave(onEnd)}
        onTypeInstead={() => leave(onTypeInstead)}
      />
      {previews.length && mobile ? (
        <div className="absolute inset-x-3 bottom-3 flex flex-col gap-2">{cards}</div>
      ) : null}
      <PreviewOverlay preview={shownPreview} mobile={mobile} onClose={() => setPreviewId(null)} />
    </div>
  );
}

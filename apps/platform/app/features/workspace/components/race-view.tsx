import {
  AlertCircleIcon,
  BubbleChatIcon,
  CheckmarkCircle02Icon,
  LinkSquare02Icon,
  MoreHorizontalIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
  type QueryClient,
} from "@tanstack/react-query";
import { Link, notFound, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Shimmer } from "@/components/ui/shimmer";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { StatusMark } from "@/components/ui/status-mark";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { settleWorkspaceRace } from "@/features/projects/projects.functions";
import { VoiceModeView } from "@/features/voice/components/voice-mode-view";
import { latestExposedApp } from "@/features/voice/voice-mode";
import { cn } from "@/lib/utils";

import {
  ChatActionError,
  chatStartPhases,
  owedOpening,
  postChatAction,
  previewFixPrompt,
  readChatSnapshot,
  useProjectChat,
  type ChatTurn,
  type ComposerSubmission,
} from "../chat";
import { useMessageDeliveries } from "../deliveries";
import type { ProjectStatus, ProjectView, RaceView } from "../model";
import { modelCatalogQueryOptions } from "../model-catalog";
import type { ModelChoice } from "../new-app-choice";
import { projectQueryOptions, projectsQueryOptions, raceQueryOptions } from "../queries";
import {
  currentStep,
  laneStatus,
  raceAgentNames,
  racePrompt,
  raceSides,
  turnEditedFiles,
} from "../race";
import { cancelOpening, useOpeningMessage } from "../send";
import { formatDuration } from "../turn-steps";
import { workbenchKey, workbenchQueries } from "../workbench.queries";
import { AppHeader } from "./app-header";
import { Composer } from "./composer";
import { HarnessMark } from "./harness-mark";
import { RaceMarks, SideModelPicker } from "./model-picker";
import { RaceStatusRings, ThreadStatusGlyph } from "./thread-status-glyph";
import { ToolStepLine } from "./tool-activity";
import { StartingChecklist, Transcript, type Delivery } from "./transcript";
import { AppErrorNotice, LivePreview } from "./workbench";

type Side = ProjectView["agent"];

function refreshInterval(status: ProjectStatus | undefined) {
  if (status === "starting") return 1500;
  return status === "limited" ? 3000 : false;
}

/**
 * One side of the race: its project, its own chat stream and its first message's delivery. Each
 * lane subscribes to its own journal, and each stream pauses on its own while the page is hidden.
 */
function useRaceLane(projectId: string) {
  const { data: project } = useSuspenseQuery({
    ...projectQueryOptions(projectId),
    refetchInterval: (query) => refreshInterval(query.state.data?.status),
  });
  const chat = useProjectChat(projectId, project?.status === "starting");
  const first = owedOpening(useOpeningMessage(projectId), chat.turns ?? []);
  const deliveries = useMessageDeliveries(projectId, chat, first);
  const turns = chat.turns ?? [];
  const latest = turns.at(-1);
  const starting = project?.status === "starting" || chat.connection === "starting";
  // The model and effort this side runs with; follow-ups keep them.
  const choice: ModelChoice = {
    model: latest?.model ?? first?.submission.model,
    effort: latest?.effort ?? first?.submission.effort,
  };
  return {
    projectId,
    project,
    chat,
    turns,
    first,
    deliveries,
    latest,
    starting,
    running: !!latest && !latest.outcome,
    finished: turns.some((turn) => turn.outcome),
    canAct: chat.connection === "connected" && !chat.action.isPending && (!first || !!first.error),
    choice,
  };
}

type Lane = ReturnType<typeof useRaceLane> & { project: ProjectView };

/**
 * Each side's model for its next follow-up, once the owner picks one on its lane. The race page
 * keeps it, so the lanes and voice mode send with the same picks.
 */
export type RacePicks = Partial<Record<Side, ModelChoice>>;

const statusOf = (lane: Lane) =>
  lane.starting ? "starting" : laneStatus(lane.latest, lane.project);

/** Both lanes, each sending with the model picked for its side, else its latest turn's. */
function useRaceLanes(race: RaceView, picks: RacePicks) {
  const claude = useRaceLane(race.claude);
  const codex = useRaceLane(race.codex);
  const { project: claudeProject } = claude;
  const { project: codexProject } = codex;
  if (!claudeProject || !codexProject) throw notFound();
  const claudeLane: Lane = {
    ...claude,
    project: claudeProject,
    choice: picks.claude ?? claude.choice,
  };
  const codexLane: Lane = { ...codex, project: codexProject, choice: picks.codex ?? codex.choice };
  return { claudeLane, codexLane, lanes: [claudeLane, codexLane] };
}

/** The delivery the lane's step line names: one that failed first, else the newest on its way. */
function laneDelivery(lane: Lane): Delivery | undefined {
  const { deliveries } = lane;
  return (deliveries.find(({ delivery }) => delivery.state !== "sending") ?? deliveries.at(-1))
    ?.delivery;
}

/** A message this side is still delivering, optionally only the one with this prompt. */
const laneSending = (lane: Lane, prompt?: string) =>
  lane.deliveries.some(
    ({ delivery }) =>
      delivery.state === "sending" && (prompt === undefined || delivery.prompt === prompt),
  );

function elapsed(turn: { startedAt: string; endedAt?: string }) {
  if (!turn.endedAt) return null;
  const ms = Date.parse(turn.endedAt) - Date.parse(turn.startedAt);
  return Number.isFinite(ms) ? formatDuration(Math.max(0, Math.floor(ms / 1000)) * 1000) : null;
}

function StepIcon({
  icon,
  tone,
}: {
  icon: typeof AlertCircleIcon;
  tone: "text-danger" | "text-success";
}) {
  return (
    <HugeiconsIcon
      icon={icon}
      strokeWidth={1.75}
      aria-hidden
      className={cn("size-3.5 shrink-0", tone)}
    />
  );
}

/** A message this side did not confirm or refused, with Retry when it can run again. */
function UndeliveredStep({ delivery }: { delivery: Extract<Delivery, { error: string }> }) {
  return (
    <>
      <StepIcon icon={AlertCircleIcon} tone="text-danger" />
      <span className="shrink-0 text-danger">Message not sent</span>
      <span className="min-w-0 flex-1 truncate text-faint-foreground" title={delivery.error}>
        {delivery.error}
      </span>
      {delivery.retry ? (
        <Button variant="ghost" size="xs" onClick={delivery.retry}>
          Retry
        </Button>
      ) : null}
    </>
  );
}

/** How the newest finished turn ended: its time and the files it edited. */
function OutcomeStep({ turn }: { turn: ChatTurn & { outcome: NonNullable<ChatTurn["outcome"]> } }) {
  const time = elapsed(turn);
  const { status } = turn.outcome;
  if (status === "failed")
    return (
      <>
        <StepIcon icon={AlertCircleIcon} tone="text-danger" />
        <span className="text-danger">Turn failed</span>
        {time ? <span className="text-faint-foreground">· worked {time}</span> : null}
      </>
    );
  if (status === "limited") return <span>Provider limit reached</span>;
  if (status === "stopped") return <span>{time ? `Stopped after ${time}` : "Stopped"}</span>;
  const files = turnEditedFiles(turn);
  return (
    <>
      <StepIcon icon={CheckmarkCircle02Icon} tone="text-success" />
      <span>{time ? `Worked for ${time}` : "Done"}</span>
      {files ? (
        <span className="text-faint-foreground">
          · {files} {files === 1 ? "file" : "files"}
        </span>
      ) : null}
    </>
  );
}

/** The lane's one step line: live step while working, else how the turn ended. */
function LaneStep({ lane, delivery }: { lane: Lane; delivery: Delivery | undefined }) {
  const { latest } = lane;
  if (delivery && delivery.state !== "sending") return <UndeliveredStep delivery={delivery} />;
  if (lane.starting) return <Shimmer>Starting workspace</Shimmer>;
  if (!latest) return delivery ? <Shimmer>Sending</Shimmer> : <span>Not started</span>;
  const step = latest.outcome ? undefined : currentStep(latest);
  return (
    <>
      {latest.outcome ? (
        <OutcomeStep turn={{ ...latest, outcome: latest.outcome }} />
      ) : step ? (
        <ToolStepLine item={step} />
      ) : (
        <Shimmer>Working</Shimmer>
      )}
      {lane.chat.queued !== null ? <span className="text-faint-foreground">· Queued</span> : null}
    </>
  );
}

function LaneEmpty({
  title,
  status,
  children,
  retry,
}: {
  title: string;
  status: "working" | "failed" | "not-started";
  children: string;
  retry?: () => void;
}) {
  return (
    <Empty size="sm">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <StatusMark status={status} size="lg" label={title} />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      {retry ? (
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={retry}>
            Retry
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

/** While the sandbox starts: the compact three-step checklist once the probe names a phase. */
function LaneStarting({ lane }: { lane: Lane }) {
  const { startup } = lane.chat;
  if (!startup || !chatStartPhases.some((phase) => startup.seen[phase] !== undefined))
    return (
      <LaneEmpty title="Starting workspace" status="working">
        Reserving a sandbox and loading the toolchain. The preview connects once the app runs.
      </LaneEmpty>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-4.5">
      <StartingChecklist
        startup={startup}
        agentName={raceAgentNames[lane.project.agent]}
        sending={!!lane.first}
        compact
      />
    </div>
  );
}

function usePreviewUrl(lane: Lane) {
  return useQuery(workbenchQueries.preview(lane.projectId, !lane.starting));
}

/** The lane's preview: the live app, or why there is none yet. */
function LanePreview({ lane, delivery }: { lane: Lane; delivery: Delivery | undefined }) {
  const preview = usePreviewUrl(lane);
  // A first message that could not be delivered ends the wait; its step line says why.
  if (lane.starting && !lane.first?.error) return <LaneStarting lane={lane} />;
  const url = preview.data?.url;
  if (url) {
    const address = new URL(url);
    return (
      <LivePreview
        key={`${address.origin}${address.pathname}`}
        url={url}
        address={address}
        device="desktop"
        reloads={0}
      />
    );
  }
  if (lane.running || delivery?.state === "sending")
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-surface-sunken p-4.5 text-ui text-muted-foreground">
        <Shimmer>Building the app</Shimmer>
      </div>
    );
  if (!preview.data && preview.isError)
    return (
      <LaneEmpty title="Preview unavailable" status="failed" retry={() => void preview.refetch()}>
        The sandbox did not answer. Retry, or ask for the app to be restarted.
      </LaneEmpty>
    );
  if (!preview.data && preview.isFetching)
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 bg-surface-sunken p-4.5" aria-busy="true">
        <Skeleton className="h-full rounded-lg" />
      </div>
    );
  return (
    <LaneEmpty title="No preview yet" status="not-started">
      {`Ask ${raceAgentNames[lane.project.agent]} to build or run the app. It opens here when it’s ready.`}
    </LaneEmpty>
  );
}

/**
 * The lane's model: a button opening that agent's model list. A pick applies to this side's next
 * follow-up from the shared composer; until then the lane names its latest turn's model.
 */
function LaneModel({
  agent,
  choice,
  onChange,
}: {
  agent: Side;
  choice: ModelChoice;
  onChange: (choice: ModelChoice) => void;
}) {
  // The lane names its model from the catalog even while the list is closed.
  useQuery(modelCatalogQueryOptions(agent));
  const name = raceAgentNames[agent];
  return (
    <SideModelPicker
      agent={agent}
      model={choice.model}
      effort={choice.effort}
      title={`${name}'s side`}
      placement="lane"
      onChange={onChange}
    />
  );
}

/** One side's own send (Fix it), when it can take a message now. */
function laneSend(lane: Lane, prompt: string) {
  if (!lane.canAct || lane.running || lane.chat.queued !== null || laneSending(lane))
    return undefined;
  return () => lane.chat.action.mutate({ action: "send", prompt, ...lane.choice });
}

function laneStopping(lane: Lane) {
  return lane.chat.action.isPending && lane.chat.action.variables?.action === "stop";
}

/** The dev-server error above the lane's preview, with this side's own Fix it. */
function LaneAppError({ lane }: { lane: Lane }) {
  const error = lane.chat.previewError;
  if (!error || lane.starting) return null;
  const prompt = previewFixPrompt(error);
  return (
    <AppErrorNotice
      error={{
        summary: error.summary,
        // Only this error's own Fix it send, or a running turn, reads "Fixing".
        fixing: laneSending(lane, prompt) || lane.running,
        reason: lane.chat.queued !== null ? "Available when the queue is empty" : undefined,
        onFix: laneSend(lane, prompt),
      }}
    />
  );
}

/** Chat, Open in new tab, then Stop while it works or Keep this one once a turn finished. */
function LaneFooter({
  lane,
  chatOpen,
  onToggleChat,
  settling,
  onKeep,
}: {
  lane: Lane;
  chatOpen: boolean;
  onToggleChat: () => void;
  settling: boolean;
  onKeep: () => void;
}) {
  const name = raceAgentNames[lane.project.agent];
  const url = usePreviewUrl(lane).data?.url;
  const stopping = laneStopping(lane);
  return (
    <div className="flex shrink-0 items-center gap-1 border-t px-2 py-1.5">
      <Button variant="ghost" size="xs" aria-pressed={chatOpen} onClick={onToggleChat}>
        <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} data-icon="inline-start" />
        {chatOpen ? "Hide chat" : "Chat"}
      </Button>
      {url ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button asChild variant="ghost" size="icon-xs">
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${name}'s app in a new tab`}
              >
                <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.75} />
              </a>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Open in a new tab</TooltipContent>
        </Tooltip>
      ) : null}
      <span className="min-w-0 flex-1" />
      {lane.running ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={stopping || lane.chat.connection !== "connected"}
          onClick={() => lane.chat.action.mutate({ action: "stop" })}
        >
          {stopping ? (
            <Spinner data-icon="inline-start" aria-hidden />
          ) : (
            <HugeiconsIcon icon={StopIcon} strokeWidth={1.75} data-icon="inline-start" />
          )}
          Stop
        </Button>
      ) : lane.finished ? (
        <Button size="xs" disabled={settling} onClick={onKeep}>
          Keep this one
        </Button>
      ) : null}
    </div>
  );
}

function RaceLane({
  lane,
  hidden,
  settling,
  onKeep,
  onModelChange,
}: {
  lane: Lane;
  /** Not the side the phone switch shows. */
  hidden: boolean;
  settling: boolean;
  onKeep: () => void;
  onModelChange: (choice: ModelChoice) => void;
}) {
  const [chatOpen, setChatOpen] = useState(false);
  const { project } = lane;
  const delivery = laneDelivery(lane);
  const name = raceAgentNames[project.agent];
  return (
    <section
      aria-label={`${name}'s app`}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-panel bg-card shadow-panel",
        hidden && "max-md:hidden",
      )}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b pr-2.5 pl-3 text-ui">
        <HarnessMark harness={project.agent} className="size-4" />
        <span className="shrink-0 font-medium">{name}</span>
        <LaneModel agent={project.agent} choice={lane.choice} onChange={onModelChange} />
        <span className="min-w-0 flex-1" />
        <ThreadStatusGlyph status={lane.starting ? "starting" : laneStatus(lane.latest, project)} />
      </div>
      <div
        role="status"
        className="flex h-8 shrink-0 items-center gap-2 overflow-hidden border-b px-3 text-ui whitespace-nowrap text-muted-foreground"
      >
        <LaneStep lane={lane} delivery={delivery} />
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <LaneAppError lane={lane} />
        <LanePreview lane={lane} delivery={delivery} />
        {chatOpen ? (
          <div
            role="region"
            aria-label={`${name}'s chat`}
            className="absolute inset-0 z-10 flex min-h-0 flex-col bg-popover"
          >
            <Transcript
              turns={lane.turns}
              deliveries={lane.deliveries}
              starting={lane.starting && !lane.first?.error}
            />
          </div>
        ) : null}
      </div>
      <LaneFooter
        lane={lane}
        chatOpen={chatOpen}
        onToggleChat={() => setChatOpen(!chatOpen)}
        settling={settling}
        onKeep={onKeep}
      />
    </section>
  );
}

function RaceMenu({ race }: { race: RaceView }) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Race menu">
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Race menu</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          {raceSides.map((side) => (
            <DropdownMenuItem key={side} asChild>
              <Link to="/p/$projectId" params={{ projectId: race[side] }}>
                <HarnessMark harness={side} className="size-4" />
                Open {raceAgentNames[side]}'s app
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Ends the race and opens the app that continues (DESIGN.md "Race page"). */
function useSettleRace(race: RaceView) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    retry: false,
    mutationFn: async ({
      keep,
      quiesce,
    }: {
      keep: string;
      open: string;
      /** Settles the side let go first, so nothing more runs on the archived app. */
      quiesce?: () => Promise<void>;
    }) => {
      await quiesce?.();
      const result = await settleWorkspaceRace({ data: { raceId: race.id, keep } });
      if ("error" in result) throw new Error(result.error);
      return result;
    },
    onSuccess: async (_, { keep, open }) => {
      await navigate({ to: "/p/$projectId", params: { projectId: open } });
      queryClient.removeQueries({ queryKey: raceQueryOptions(race.id).queryKey });
      for (const side of raceSides) {
        const projectId = race[side];
        if (keep === "both" || keep === projectId) {
          void queryClient.invalidateQueries({
            queryKey: projectQueryOptions(projectId).queryKey,
            exact: true,
          });
          continue;
        }
        // The archived side is gone from every list; drop what this page read of it.
        for (const queryKey of [
          projectQueryOptions(projectId).queryKey,
          ["project-chat", projectId],
          ["project-chat-ready", projectId],
          workbenchKey(projectId),
        ])
          queryClient.removeQueries({ queryKey });
      }
      void queryClient.invalidateQueries({
        queryKey: projectsQueryOptions().queryKey,
        exact: true,
      });
    },
    onError: (error) => toast.error(error.message),
  });
}

/**
 * Lets go of a race side before the settle archives it: calls off a first message still on its
 * way (one already at the relay settles first), then, from the journal as it is now rather than
 * the render's, removes its queued prompt and stops its turn, so nothing more runs on the
 * archived app. A side with nothing running gets no request, which would start its sandbox.
 * Best effort: a refusal leaves the runtime to idle out, as the settle's retire does.
 */
async function quiesceLane(queryClient: QueryClient, lane: Lane) {
  const delivered = await cancelOpening(queryClient, lane.projectId);
  const snapshot = readChatSnapshot(queryClient, lane.projectId);
  const latest = snapshot?.turns.at(-1);
  const { action } = lane.chat;
  // The cached journal speaks only for a live stream: a paused or reconnecting side's sandbox
  // may have stopped, and a request would start it right before it is archived.
  const live = lane.chat.connection === "connected" && snapshot?.connection === "connected";
  if (live && snapshot?.queued != null)
    await action.mutateAsync({ action: "remove" }).catch(() => undefined);
  // A first message just delivered starts a turn the journal may not show yet.
  if (delivered || (live && latest && !latest.outcome))
    await action.mutateAsync({ action: "stop" }).catch(() => undefined);
}

/**
 * The model a lane pick re-applies to that side's queued prompt. It is the page's own edit, not
 * the owner's: a prompt that already started (the runtime's 409) leaves nothing to re-apply.
 */
function useReapplyQueued() {
  return useMutation({
    retry: false,
    mutationFn: async ({
      projectId,
      prompt,
      choice,
    }: {
      projectId: string;
      prompt: string;
      choice: ModelChoice;
    }) => {
      try {
        await postChatAction(projectId, { action: "edit", prompt, ...choice });
      } catch (error) {
        if (error instanceof ChatActionError && error.movedOn) return;
        throw error;
      }
    },
  });
}

/** A side whose queue edit or removal failed, named, for the shared composer's queue tray. */
function raceQueueError(lanes: readonly Lane[], reapply: ReturnType<typeof useReapplyQueued>) {
  for (const lane of lanes) {
    const { action } = lane.chat;
    const kind = action.variables?.action;
    if ((kind === "edit" || kind === "remove") && action.error)
      return `${raceAgentNames[lane.project.agent]}: ${action.error.message}`;
    // Only while the prompt it tried to re-apply is still the one waiting on this side.
    if (
      reapply.error &&
      reapply.variables?.projectId === lane.projectId &&
      reapply.variables.prompt === (lane.chat.queued ?? null)
    )
      return `${raceAgentNames[lane.project.agent]}: ${reapply.error.message}`;
  }
  return undefined;
}

/**
 * The race page (DESIGN.md "Race page"): Claude's and Codex's apps from one prompt in two equal
 * lanes, one shared composer that asks both, and Keep this one / Keep both to end the race. On
 * phones a switch shows one lane at a time.
 */
export function RaceView({
  race,
  picks,
  onPick,
}: {
  race: RaceView;
  picks: RacePicks;
  onPick: (side: Side, choice: ModelChoice) => void;
}) {
  const { claudeLane, codexLane, lanes } = useRaceLanes(race, picks);
  const [shown, setShown] = useState<Side>("claude");
  const queryClient = useQueryClient();
  const settle = useSettleRace(race);
  const reapply = useReapplyQueued();
  const prompt = racePrompt(lanes, lanes.find((lane) => lane.first)?.first?.submission.prompt);
  const busy = lanes.some((lane) => lane.running);
  const canSend = lanes.every((lane) => lane.canAct);
  const queued = lanes.find((lane) => lane.chat.queued !== null)?.chat.queued ?? null;
  const keep = (lane: Lane) => {
    // The side let go goes quiet first, so its sandbox can retire.
    const dropped = lanes.filter((other) => other !== lane);
    settle.mutate({
      keep: lane.projectId,
      open: lane.projectId,
      quiesce: async () => {
        await Promise.all(dropped.map((other) => quiesceLane(queryClient, other)));
      },
    });
  };
  const sendBoth = (input: ComposerSubmission) => {
    const { prompt: text, attachments } = input;
    for (const lane of lanes)
      lane.chat.action.mutate({ action: "send", prompt: text, attachments, ...lane.choice });
  };
  return (
    <section aria-label="Race" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader
        title={race.title}
        mark={<RaceStatusRings claude={statusOf(claudeLane)} codex={statusOf(codexLane)} />}
        subtitle="Claude vs Codex"
      >
        {lanes.every((lane) => lane.finished) ? (
          <Button
            variant="outline"
            size="xs"
            disabled={settle.isPending}
            onClick={() => settle.mutate({ keep: "both", open: race[shown] })}
          >
            Keep both
          </Button>
        ) : null}
        <RaceMenu race={race} />
      </AppHeader>
      {prompt ? (
        <p
          className="shrink-0 truncate border-b px-3.5 py-2 text-ui text-muted-foreground"
          title={prompt.prompt}
        >
          {prompt.followUp ? `Then: “${prompt.prompt}”` : `“${prompt.prompt}”`}
        </p>
      ) : null}
      <div className="flex justify-center pt-2 md:hidden">
        <ToggleGroup
          type="single"
          aria-label="Show"
          value={shown}
          onValueChange={(value) => {
            if (value === "claude" || value === "codex") setShown(value);
          }}
        >
          {raceSides.map((side) => (
            <ToggleGroupItem key={side} value={side} size="sm">
              <HarnessMark harness={side} className="size-4" />
              {raceAgentNames[side]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex min-h-0 flex-1 gap-2.5 bg-background p-2.5">
        {lanes.map((lane) => (
          <RaceLane
            key={lane.projectId}
            lane={lane}
            hidden={lane.project.agent !== shown}
            settling={settle.isPending}
            onKeep={() => keep(lane)}
            onModelChange={(choice) => {
              onPick(lane.project.agent, choice);
              // A prompt already queued on this side runs with the model its lane now shows.
              const waiting = lane.chat.queued ?? null;
              if (
                waiting !== null &&
                lane.chat.connection === "connected" &&
                !lane.chat.action.isPending &&
                !reapply.isPending
              )
                reapply.mutate({ projectId: lane.projectId, prompt: waiting, choice });
            }}
          />
        ))}
      </div>
      <Composer
        placeholder="Ask both for a change. Keep one when you're sure."
        busy={busy}
        submitting={lanes.some(
          (lane) => lane.chat.action.isPending && lane.chat.action.variables?.action === "send",
        )}
        stopping={lanes.some(
          (lane) => lane.chat.action.isPending && lane.chat.action.variables?.action === "stop",
        )}
        toolbarHint={
          <span className="flex min-w-0 items-center gap-1.5 px-1.5 text-xs text-faint-foreground">
            <RaceMarks />
            Sends to both
          </span>
        }
        queued={queued}
        queueError={raceQueueError(lanes, reapply)}
        onSend={
          canSend
            ? (input, clear) => {
                // The message leaves the composer at once; a failed send shows on its lane.
                sendBoth(input);
                clear();
              }
            : undefined
        }
        onStop={
          busy && lanes.every((lane) => lane.chat.connection === "connected")
            ? () => {
                for (const lane of lanes)
                  if (lane.running) lane.chat.action.mutate({ action: "stop" });
              }
            : undefined
        }
        onEdit={
          queued !== null && canSend
            ? (text, onSuccess) => {
                const edits = lanes
                  .filter((lane) => lane.chat.queued !== null)
                  .map((lane) =>
                    lane.chat.action.mutateAsync({ action: "edit", prompt: text, ...lane.choice }),
                  );
                // The editor closes only once both sides took the edit; a failure is the tray's.
                void Promise.allSettled(edits).then((results) => {
                  if (results.every((result) => result.status === "fulfilled")) onSuccess();
                });
              }
            : undefined
        }
        onRemove={
          queued !== null && canSend
            ? () => {
                for (const lane of lanes)
                  if (lane.chat.queued !== null) lane.chat.action.mutate({ action: "remove" });
              }
            : undefined
        }
      />
    </section>
  );
}

/** A side whose conversation is unavailable, or whose Stop failed, named for the headline. */
function raceVoiceError(lanes: readonly Lane[]) {
  for (const lane of lanes) {
    const name = raceAgentNames[lane.project.agent];
    if (lane.chat.connection === "unavailable") return `${name}'s conversation is unavailable.`;
    const { action } = lane.chat;
    if (action.variables?.action === "stop" && action.error)
      return `${name}: ${action.error.message}`;
  }
  return undefined;
}

/**
 * Voice mode on a race (DESIGN.md "Voice"): both sides' journals feed one caption stream, each
 * line labelled Claude or Codex, and every sentence goes to both, each with its own model.
 */
export function RaceVoiceView({
  race,
  picks,
  onEnd,
  onTypeInstead,
}: {
  race: RaceView;
  picks: RacePicks;
  onEnd: () => void;
  onTypeInstead: () => void;
}) {
  const { claudeLane, codexLane, lanes } = useRaceLanes(race, picks);
  const running = lanes.filter((lane) => lane.running);
  const connected = lanes.every((lane) => lane.chat.connection === "connected");
  const deliveries = lanes.flatMap((lane) =>
    lane.deliveries.map(({ delivery }) => ({ agent: lane.project.agent, delivery })),
  );
  const previews = lanes.flatMap((lane) => {
    const exposed = latestExposedApp(lane.turns);
    return exposed
      ? [
          {
            projectId: lane.projectId,
            title: exposed.title,
            agent: lane.project.agent,
            exposedAt: exposed.exposedAt,
          },
        ]
      : [];
  });
  return (
    <section aria-label="Race" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader
        title={race.title}
        mark={<RaceStatusRings claude={statusOf(claudeLane)} codex={statusOf(codexLane)} />}
        subtitle="Claude vs Codex"
      >
        <RaceMenu race={race} />
      </AppHeader>
      <VoiceModeView
        agent="both"
        lanes={lanes.map((lane) => ({
          agent: lane.project.agent,
          turns: lane.turns,
          queued: lane.chat.queued ?? null,
        }))}
        deliveries={deliveries}
        connected={connected}
        error={raceVoiceError(lanes)}
        starting={lanes.some((lane) => lane.starting && !lane.first?.error)}
        previews={previews}
        stopping={lanes.some(laneStopping)}
        onSend={
          lanes.every((lane) => lane.canAct)
            ? (prompt) => {
                for (const lane of lanes)
                  lane.chat.action.mutate({ action: "send", prompt, ...lane.choice });
              }
            : undefined
        }
        onStop={
          running.length && connected
            ? () => {
                for (const lane of running) lane.chat.action.mutate({ action: "stop" });
              }
            : undefined
        }
        onEnd={onEnd}
        onTypeInstead={onTypeInstead}
      />
    </section>
  );
}

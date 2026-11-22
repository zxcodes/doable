import {
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  ChevronDown,
  CircleIcon,
  GithubIcon,
  InformationCircleIcon,
  RefreshIcon,
  StopCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Marker, MarkerContent } from "@/components/ui/marker";
import { Message, MessageContent } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Shimmer } from "@/components/ui/shimmer";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { StatusMark } from "@/components/ui/status-mark";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConnectionsDialog } from "@/features/connections/connections-dialog";
import { cn } from "@/lib/utils";

import {
  chatStartPhases,
  useChatStartup,
  type ChatStartPhase,
  type ChatStartup,
  type ChatTurn,
  type ComposerSubmission,
} from "../chat";
import type { ProjectView } from "../model";
import { projectQueryOptions } from "../queries";
import { isPlanItem, planStates, type TranscriptPlan } from "../transcript-plan";
import {
  formatDuration,
  isToolActivity,
  questionPrompts,
  type ToolActivityItem,
} from "../turn-steps";
import { workbenchQueries } from "../workbench.queries";
import { ExposedApps } from "./exposed-apps";
import { MarkdownText } from "./markdown";
import { MessageActionMenu } from "./message-actions";
import { MessageDeliveryNote } from "./message-delivery-note";
import { OwnerAttachments } from "./owner-attachments";
import { PlanChecklist } from "./plan-checklist";
import { QuestionForm } from "./question-form";
import { ToolActivityGroupView, TurnWorkingFor } from "./tool-activity";
import { TranscriptCard } from "./transcript-card";

const column = "mx-auto w-full max-w-column";
/**
 * The transcript's gutter, inside each scroller item: items use `content-visibility: auto`, which
 * clips paint at their edges, so a card's hairline and drop shadow need room within the item on
 * every side (1px above for the lit top edge, 4px below for the shadow). It lives on a wrapper,
 * since the item primitive owns its own classes.
 */
const gutter = "px-3.5 pt-px pb-1 md:px-5.5";

/** A thread with nothing in it yet reads as the new-thread greeting. */
export function TranscriptStart() {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto px-6 py-4 text-center">
      <h2 className="text-2xl font-semibold tracking-tight">What are we building?</h2>
    </div>
  );
}

export function TranscriptSkeleton() {
  return (
    <div className="min-h-0 flex-1 overflow-hidden px-3.5 pt-4.5 md:px-5.5 md:pt-6.5" aria-busy>
      <div className={column}>
        <Skeleton className="ml-auto h-10 w-[58%] rounded-xl" />
        <Skeleton className="mt-5.5 h-3 w-[92%]" />
        <Skeleton className="mt-3 h-3 w-[84%]" />
        <Skeleton className="mt-3 h-3 w-[40%]" />
        <Skeleton className="mt-5 h-14 w-full" />
      </div>
    </div>
  );
}

type OwnerSegment = { start: number } & (
  | { kind: "text"; text: string }
  | { kind: "code"; language: string; code: string }
);

const FENCE = /^```([^\n`]*)\n([\s\S]*?)\n?```[ \t]*$/gmu;

/** Fenced blocks read as code; the rest stays prose exactly as typed. */
function ownerSegments(text: string): OwnerSegment[] {
  const segments: OwnerSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(FENCE)) {
    const before = text.slice(cursor, match.index).replace(/\n$/, "");
    if (before.trim()) segments.push({ start: cursor, kind: "text", text: before });
    segments.push({
      start: match.index,
      kind: "code",
      language: match[1]?.trim() || "plaintext",
      code: match[2] ?? "",
    });
    cursor = match.index + match[0].length;
  }
  const rest = text.slice(cursor).replace(/^\n/, "");
  if (rest.trim()) segments.push({ start: cursor, kind: "text", text: rest });
  return segments.length ? segments : [{ start: 0, kind: "text", text }];
}

/** Owner prose stays literal: line breaks kept, fences as code blocks. */
function OwnerText({ text }: { text: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {ownerSegments(text).map((segment) => {
        // A segment's position in the message is its stable identity.
        const key = segment.start;
        return segment.kind === "text" ? (
          <p key={key} className="whitespace-pre-wrap wrap-anywhere">
            {segment.text}
          </p>
        ) : (
          <CodeBlock key={key} size="sm">
            <CodeBlockContent
              wrap
              language={segment.language}
              code={segment.code}
              className="max-h-80"
            />
          </CodeBlock>
        );
      })}
    </div>
  );
}

function OwnerMessage({
  prompt,
  attachments,
  createdAt,
  deliveryState,
}: ComposerSubmission & {
  /** Set once the message is in the journal; its actions are offered only then. */
  createdAt?: string;
  deliveryState?: ReactNode;
}) {
  return (
    <Message align="end">
      <MessageContent>
        {attachments?.length ? <OwnerAttachments attachments={attachments} /> : null}
        {prompt ? (
          <Bubble variant="secondary">
            <BubbleContent>
              <OwnerText text={prompt} />
            </BubbleContent>
          </Bubble>
        ) : null}
        {createdAt && prompt ? (
          <MessageActionMenu createdAt={createdAt} copyValue={prompt} copyLabel="Copy message" />
        ) : null}
        {deliveryState}
      </MessageContent>
    </Message>
  );
}

/** `18s`, only from what the transcript measured for the turn. */
function TurnMetaText({ turn }: { turn: ChatTurn }) {
  if (!turn.endedAt) return null;
  const duration = Date.parse(turn.endedAt) - Date.parse(turn.startedAt);
  if (!Number.isFinite(duration) || duration < 0) return null;
  return (
    <span className="flex items-center gap-1.5 font-normal tabular-nums">
      <span aria-hidden="true">·</span>
      <span title="Turn duration">{formatDuration(duration)}</span>
    </span>
  );
}

function AssistantMessage({
  item,
  meta,
  onOpenPreview,
  previewOrigin,
}: {
  item: Extract<ChatTurn["items"][number], { kind: "assistant_message" }>;
  meta?: ReactNode;
  onOpenPreview?: () => void;
  previewOrigin?: string;
}) {
  return (
    <Message>
      <MessageContent>
        <Bubble variant="ghost">
          <BubbleContent>
            <MarkdownText
              text={item.text}
              previewOrigin={previewOrigin}
              onOpenPreview={onOpenPreview}
            />
          </BubbleContent>
        </Bubble>
        {!item.streaming && item.text.trim() ? (
          <MessageActionMenu
            createdAt={item.createdAt}
            meta={meta}
            copyValue={item.text}
            copyLabel="Copy response"
          />
        ) : null}
      </MessageContent>
    </Message>
  );
}

/** Summarize only the first line; disclosure keeps the complete diagnostic. */
function TranscriptNotice({
  notice,
  action,
  icon,
  tone,
}: {
  notice: string;
  /** One recovery action, shown before Details. */
  action?: ReactNode;
  icon: ComponentProps<typeof HugeiconsIcon>["icon"];
  tone: "neutral" | "warning" | "danger";
}) {
  const firstLine = notice.trim().split(/\r?\n/u)[0] ?? notice;
  const characters = Array.from(firstLine);
  const summary = characters.length > 200 ? `${characters.slice(0, 200).join("")}…` : firstLine;
  const disclosed = summary !== notice.trim() ? notice : undefined;
  const marker = (
    <Marker variant="notice" tone={tone}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} className="shrink-0" aria-hidden />
      <MarkerContent>
        {tone === "warning" ? <span className="sr-only">Warning: </span> : null}
        {disclosed === undefined ? notice : summary}
      </MarkerContent>
    </Marker>
  );
  if (!disclosed && !action) return marker;
  return (
    <Collapsible className="flex min-w-0 flex-col gap-1">
      {marker}
      <div className="flex flex-wrap items-center gap-1">
        {action}
        {disclosed ? (
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="xs">
              <HugeiconsIcon icon={ChevronDown} strokeWidth={1.75} data-icon="inline-start" />
              Details
            </Button>
          </CollapsibleTrigger>
        ) : null}
      </div>
      {disclosed ? (
        <CollapsibleContent>
          <CodeBlock size="sm">
            <CodeBlockContent wrap language="plaintext" code={disclosed} className="max-h-64" />
          </CodeBlock>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}

/** Retry names why it is unavailable in its tooltip, like the message actions. */
function RetryTurnButton({
  onRetry,
  disabledReason,
}: {
  onRetry: () => void;
  disabledReason?: string;
}) {
  const button = (
    <Button variant="ghost" size="xs" disabled={Boolean(disabledReason)} onClick={onRetry}>
      <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.75} data-icon="inline-start" />
      Retry
    </Button>
  );
  if (!disabledReason) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{disabledReason}</TooltipContent>
    </Tooltip>
  );
}

const boundaries = {
  failed: {
    label: "Turn failed",
    mark: AlertCircleIcon,
    tone: "danger",
    icon: AlertCircleIcon,
    fallback: "The agent could not finish this turn.",
  },
  stopped: {
    label: "Interrupted",
    mark: StopCircleIcon,
    tone: "neutral",
    icon: InformationCircleIcon,
    fallback: "Interrupted",
  },
} as const;

/** A stopped or failed turn ends on a separator, then its notice and Retry. */
function TurnBoundary({
  outcome,
  onRetryTurn,
}: {
  outcome: NonNullable<ChatTurn["outcome"]>;
  onRetryTurn?: () => void;
}) {
  if (outcome.status !== "stopped" && outcome.status !== "failed") return null;
  const boundary = boundaries[outcome.status];
  const error = outcome.status === "failed" ? outcome.text.trim() : "";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Marker variant="separator" tone={boundary.tone} role="separator">
        <MarkerContent className="flex items-center gap-1.5">
          <HugeiconsIcon icon={boundary.mark} strokeWidth={1.75} aria-hidden />
          {boundary.label}
        </MarkerContent>
      </Marker>
      {error || onRetryTurn ? (
        <TranscriptNotice
          notice={error || boundary.fallback}
          tone={boundary.tone}
          icon={boundary.icon}
          action={onRetryTurn ? <RetryTurnButton onRetry={onRetryTurn} /> : undefined}
        />
      ) : null}
    </div>
  );
}

type TurnChunk =
  | {
      type: "prose";
      id: string;
      item: Extract<ChatTurn["items"][number], { kind: "assistant_message" }>;
    }
  | { type: "tools"; id: string; steps: ToolActivityItem[]; endedAt?: string }
  | { type: "plan"; id: string; plan: TranscriptPlan }
  | { type: "question"; id: string; prompts: NonNullable<ReturnType<typeof questionPrompts>> };

function turnChunks(turn: ChatTurn, plans: ReturnType<typeof planStates>) {
  const chunks: TurnChunk[] = [];
  let checklist: Extract<TurnChunk, { type: "plan" }> | undefined;
  for (const item of turn.items) {
    const previous = chunks.at(-1);
    // A run of tool work ends where the turn's next recorded item begins.
    if (previous?.type === "tools" && !previous.endedAt && !isToolActivity(item))
      previous.endedAt = item.createdAt;
    if (isPlanItem(item)) {
      const plan = plans.get(item);
      if (plan && checklist) checklist.plan = plan;
      else if (plan) {
        checklist = { type: "plan", id: item.id, plan };
        chunks.push(checklist);
      }
      continue;
    }
    const prompts = questionPrompts(item);
    if (prompts) {
      if (previous?.type === "tools" && !previous.endedAt) previous.endedAt = item.createdAt;
      chunks.push({ type: "question", id: item.id, prompts });
      continue;
    }
    if (item.kind === "assistant_message") {
      if (item.text.trim()) chunks.push({ type: "prose", id: item.id, item });
    } else if (isToolActivity(item)) {
      if (previous?.type === "tools" && !previous.endedAt) previous.steps.push(item);
      else chunks.push({ type: "tools", id: item.id, steps: [item] });
    }
  }
  const last = chunks.at(-1);
  if (last?.type === "tools" && !last.endedAt) last.endedAt = turn.endedAt;
  return chunks;
}

// Tool text locates the card. It never supplies the GitHub URL or proves a push.
const pushCommand =
  /(?:^|[;&|\n]\s*)(?:git\s+push(?=\s|$)|gh\s+repo\s+create(?=[^;&|\n]*\s--push(?:\s|$)))/u;

function findPush(turns: ChatTurn[], repository?: string, sha?: string) {
  if (!repository || !sha) return;
  let push: { turnId: string; commandId: string; repository: string; sha: string } | undefined;
  for (const turn of turns) {
    if (!turn.outcome) continue;
    for (const item of turn.items) {
      if (
        item.kind === "command" &&
        item.status === "completed" &&
        pushCommand.test(item.command)
      ) {
        push = { turnId: turn.id, commandId: item.id, repository, sha };
      }
    }
  }
  return push;
}

/** The verified public repository: GitHub mark, owner/name to GitHub, the pushed commit. */
function RepositoryCard({ repository, sha }: { repository: string; sha: string }) {
  return (
    <TranscriptCard
      mark={<HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} className="size-4 shrink-0" />}
      title={repository}
      titleLink={
        <a href={`https://github.com/${repository}`} target="_blank" rel="noreferrer">
          {repository}
        </a>
      }
      detail={`Public · Pushed ${sha.slice(0, 7)}`}
    />
  );
}

/** Nothing of the reply has arrived yet: the latest output is the owner's own message. */
function awaitingFirstOutput(turn: ChatTurn) {
  let latest: ChatTurn["items"][number] | undefined;
  for (const item of turn.items) if (item.kind !== "user_message") latest = item;
  return (
    !latest || (latest.kind === "assistant_message" && latest.streaming && !latest.text.trim())
  );
}

function TurnContent({
  turn,
  plans,
  retry,
  push,
  onAnswer,
  onOpenPreview,
  previewOrigin,
}: {
  turn: ChatTurn;
  /** Every turn's checklist states: Claude's task list carries across turns. */
  plans: ReturnType<typeof planStates>;
  retry?: () => void;
  push?: { commandId: string; repository: string; sha: string };
  onAnswer?: (answer: string) => void;
  onOpenPreview?: () => void;
  previewOrigin?: string;
}) {
  const chunks = turnChunks(turn, plans);
  const outcome = turn.outcome;
  let lastQuestionId: string | undefined;
  let lastProseId: string | undefined;
  for (const chunk of chunks) {
    if (chunk.type === "question") lastQuestionId = chunk.id;
    if (chunk.type === "prose") lastProseId = chunk.id;
  }
  return (
    <div className="mt-4.5 flex min-w-0 flex-col gap-3">
      {chunks.map((chunk) => {
        if (chunk.type === "prose")
          return (
            <AssistantMessage
              key={chunk.id}
              item={chunk.item}
              meta={outcome && chunk.id === lastProseId ? <TurnMetaText turn={turn} /> : undefined}
              onOpenPreview={onOpenPreview}
              previewOrigin={previewOrigin}
            />
          );
        if (chunk.type === "plan")
          return chunk.plan.steps.length ? (
            <PlanChecklist key={chunk.id} plan={chunk.plan} />
          ) : null;
        if (chunk.type === "question")
          return (
            <QuestionForm
              key={chunk.id}
              prompts={chunk.prompts}
              onAnswer={
                outcome?.status === "ready" && chunk.id === lastQuestionId ? onAnswer : undefined
              }
            />
          );
        return (
          <div key={chunk.id} className="flex min-w-0 flex-col gap-2">
            <ToolActivityGroupView items={chunk.steps} endedAt={chunk.endedAt} />
            {push && chunk.steps.some((step) => step.id === push.commandId) ? (
              <RepositoryCard repository={push.repository} sha={push.sha} />
            ) : null}
          </div>
        );
      })}
      {!outcome ? (
        <div className="flex h-6 w-full items-center justify-start gap-2.5">
          {awaitingFirstOutput(turn) ? <Spinner variant="dot" aria-label="Agent working" /> : null}
          <TurnWorkingFor since={turn.startedAt} />
        </div>
      ) : null}
      {outcome ? <TurnBoundary outcome={outcome} onRetryTurn={retry} /> : null}
    </div>
  );
}

export type Delivery = ComposerSubmission &
  (
    | { state: "sending" }
    | {
        state: "failed";
        error: string;
        /** The sandbox refused it, so it never ran; otherwise it may have arrived. */
        refused?: boolean;
        /** Refused until the owner connects the agent again (Codex without ChatGPT). */
        connect?: boolean;
        retry?: () => void;
        /** Absent where nothing local holds the message (the new-thread page). */
        discard?: () => void;
      }
    | { state: "unconfirmed"; error: string; retry?: () => void; discard?: () => void }
  );

/**
 * A send this page still owns that the sandbox did not confirm or refused, on the message's own
 * bubble. Nothing resends automatically: Retry sends it again, Discard asks first, Edit message
 * puts the text back in the composer.
 */
function FailedSendState({
  delivery,
  onEditMessage,
}: {
  delivery: Extract<Delivery, { state: "failed" }>;
  onEditMessage?: (prompt: string) => void;
}) {
  const [discarding, setDiscarding] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const { refused = false, connect = false, discard } = delivery;
  const discardButton = discard ? (
    <Button size="xs" variant="ghost" onClick={() => setDiscarding(true)}>
      Discard
    </Button>
  ) : null;
  return (
    <>
      {refused ? (
        <MessageDeliveryNote label="Not sent" detail={delivery.error}>
          {connect ? (
            <Button size="xs" variant="ghost" onClick={() => setConnecting(true)}>
              Connections
            </Button>
          ) : null}
          {connect && delivery.retry ? (
            <Button size="xs" variant="ghost" onClick={delivery.retry}>
              Retry
            </Button>
          ) : null}
          {onEditMessage ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                onEditMessage(delivery.prompt);
                discard?.();
              }}
            >
              Edit message
            </Button>
          ) : null}
          {discardButton}
        </MessageDeliveryNote>
      ) : (
        <MessageDeliveryNote label="Delivery unconfirmed" detail={delivery.error}>
          <Button
            size="xs"
            variant="ghost"
            disabled={!delivery.retry}
            onClick={() => delivery.retry?.()}
          >
            Retry
          </Button>
          {discardButton}
        </MessageDeliveryNote>
      )}
      {connect ? <ConnectionsDialog open={connecting} onOpenChange={setConnecting} /> : null}
      <DiscardDialog
        open={discarding}
        onOpenChange={setDiscarding}
        description={
          refused
            ? "This removes the message that was not sent, with its attachments. Your current draft stays."
            : "This removes only the local recovery copy, not your current draft. If the server already accepted the message, it will still run and appear in the thread."
        }
        onDiscard={() => discard?.()}
      />
    </>
  );
}

function DiscardDialog({
  open,
  onOpenChange,
  description,
  onDiscard,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  onDiscard: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard this saved message?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep message</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              onOpenChange(false);
              onDiscard();
            }}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A first message whose creation is unconfirmed: Retry, and Discard once the app went on. */
function UnconfirmedCreationState({
  delivery,
}: {
  delivery: Extract<Delivery, { state: "unconfirmed" }>;
}) {
  const [discarding, setDiscarding] = useState(false);
  const { retry, discard } = delivery;
  return (
    <>
      <MessageDeliveryNote label="Creation unconfirmed" detail={delivery.error}>
        {retry ? (
          <Button size="xs" variant="ghost" onClick={retry}>
            Retry
          </Button>
        ) : null}
        {discard ? (
          <Button size="xs" variant="ghost" onClick={() => setDiscarding(true)}>
            Discard
          </Button>
        ) : null}
      </MessageDeliveryNote>
      {discard ? (
        <DiscardDialog
          open={discarding}
          onOpenChange={setDiscarding}
          description="This removes only the local recovery copy, not your current draft. If the server already accepted the message, it will still run and appear in the thread."
          onDiscard={discard}
        />
      ) : null}
    </>
  );
}

export function DeliveryState({
  delivery,
  onEditMessage,
}: {
  delivery: Delivery;
  onEditMessage?: (prompt: string) => void;
}) {
  if (delivery.state === "failed")
    return <FailedSendState delivery={delivery} onEditMessage={onEditMessage} />;
  if (delivery.state === "unconfirmed") return <UnconfirmedCreationState delivery={delivery} />;
  return null;
}

const formatReset = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function ProviderLimitNotice({ until }: { until: string }) {
  return (
    <div
      role="status"
      className={`${column} flex items-center gap-2 text-ui text-muted-foreground`}
    >
      <StatusMark status="limited" decorative size="sm" />
      <p>
        Provider usage limit reached. It resets{" "}
        <time dateTime={until}>{formatReset.format(new Date(until))}</time>.
      </p>
    </div>
  );
}

const startSteps = {
  reserving: "Reserving a sandbox",
  loading: "Loading the toolchain",
  starting: "Starting",
} satisfies Record<ChatStartPhase, string>;

/** The current step's turning ring; reduced motion leaves it still. */
const currentRing: ComponentProps<typeof HugeiconsIcon>["icon"] = [
  [
    "circle",
    { key: "ring", cx: 12, cy: 12, r: 9, stroke: "currentColor", strokeDasharray: "3.5 3" },
  ],
];

const wholeSeconds = (ms: number) => formatDuration(Math.max(0, Math.floor(ms / 1000)) * 1000);

/** A clock for live elapsed time; it ticks only while `active`. */
function useSecondClock(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * The sandbox start as the readiness probe reported it. A step is done only once the server
 * reported a later phase (or readiness); a server that names no phase keeps the single label.
 */
function WorkspaceStarting({ sending }: { sending: boolean }) {
  const projectId = useParams({ strict: false, select: (params) => params.projectId });
  const startup = useChatStartup(projectId);
  const agent = useQuery({
    ...projectQueryOptions(projectId ?? ""),
    enabled: false,
    select: (project) => project?.agent,
  }).data;
  if (!startup || !chatStartPhases.some((phase) => startup.seen[phase] !== undefined))
    return (
      <div className={`${column} flex h-6 items-center justify-start gap-2.5`}>
        <Spinner variant="dot" aria-label="Starting workspace" />
        <Shimmer data-workspace-starting>Starting workspace</Shimmer>
      </div>
    );
  return (
    <StartingChecklist
      startup={startup}
      agentName={agent === "codex" ? "Codex" : "Claude"}
      sending={sending}
    />
  );
}

/** The sandbox start's three steps with their times; race lanes show it compact. */
export function StartingChecklist({
  startup,
  agentName,
  sending,
  compact = false,
}: {
  startup: ChatStartup;
  agentName: string;
  sending: boolean;
  /** Without the column width and the note under it. */
  compact?: boolean;
}) {
  const current = startup.ready
    ? chatStartPhases.length
    : startup.phase
      ? chatStartPhases.indexOf(startup.phase)
      : -1;
  const now = useSecondClock(current < chatStartPhases.length);
  const label = (phase: ChatStartPhase) =>
    phase === "starting" ? `${startSteps.starting} ${agentName}` : startSteps[phase];
  const currentPhase = chatStartPhases[current];
  return (
    <div className={cn(compact ? "w-full max-w-xs" : column, "flex flex-col gap-2")}>
      <div
        role="status"
        aria-label={currentPhase ? `Starting workspace: ${label(currentPhase)}` : "Workspace ready"}
        className="flex flex-col gap-1.5 rounded-panel bg-surface-sunken px-3.5 py-3 shadow-inset"
      >
        {chatStartPhases.map((phase, index) => {
          const since = startup.seen[phase];
          const next = startup.seen[chatStartPhases[index + 1] ?? "ready"];
          const state = index < current ? "done" : index === current ? "current" : "todo";
          return (
            <div
              key={phase}
              data-state={state}
              className={cn(
                "flex items-center gap-2.5 text-ui",
                state === "todo" && "text-faint-foreground",
              )}
            >
              {state === "done" ? (
                <HugeiconsIcon
                  icon={CheckmarkCircle02Icon}
                  strokeWidth={1.75}
                  className="size-3.5 shrink-0 text-success"
                  aria-hidden
                />
              ) : state === "current" ? (
                <HugeiconsIcon
                  icon={currentRing}
                  strokeWidth={1.75}
                  className="size-3.5 shrink-0 text-brand motion-safe:animate-[spin_3.5s_linear_infinite]"
                  aria-hidden
                />
              ) : (
                <HugeiconsIcon
                  icon={CircleIcon}
                  strokeWidth={1.75}
                  className="size-3.5 shrink-0 opacity-50"
                  aria-hidden
                />
              )}
              {state === "current" ? (
                <Shimmer data-workspace-starting>{label(phase)}</Shimmer>
              ) : (
                <span>{label(phase)}</span>
              )}
              {state === "done" && since !== undefined && next !== undefined ? (
                <span className="ml-auto text-xs text-faint-foreground tabular-nums">
                  {wholeSeconds(next - since)}
                </span>
              ) : state === "current" && since !== undefined ? (
                <span aria-hidden className="ml-auto text-xs text-faint-foreground tabular-nums">
                  {wholeSeconds(now - since)}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {compact ? null : (
        <p className="text-xs text-muted-foreground">
          New apps take about half a minute to start.
          {sending ? " Your message sends as soon as the sandbox is ready." : null}
        </p>
      )}
    </div>
  );
}

export function Transcript({
  turns,
  preview,
  repository,
  repositorySha,
  limit,
  deliveries = [],
  starting,
  onRetry,
  onAnswer,
  onEditMessage,
  error,
}: {
  turns: ChatTurn[];
  preview?: { projectId: string; open: () => void };
  repository?: string;
  repositorySha?: string;
  limit?: ProjectView["limit"];
  /** Messages still owed a state, oldest first, each on its own bubble after the turns. */
  deliveries?: readonly { key: string; delivery: Delivery }[];
  starting?: boolean;
  onRetry?: (input: ComposerSubmission) => void;
  onAnswer?: (input: ComposerSubmission) => void;
  /** Puts a message that was not sent back in the composer. */
  onEditMessage?: (prompt: string) => void;
  error?: string;
}) {
  const push = findPush(turns, repository, repositorySha);
  const plans = planStates(turns.flatMap((turn) => turn.items));
  // The cached preview link, read without fetching: links to its origin open in Preview.
  const previewLink = useQuery({
    ...workbenchQueries.preview(preview?.projectId ?? "", false),
  });
  const previewUrl = preview ? previewLink.data?.url : null;
  const previewOrigin = previewUrl ? new URL(previewUrl).origin : undefined;
  const latest = turns.at(-1);
  const lastSending = deliveries.reduce(
    (found, { delivery }, index) => (delivery.state === "sending" ? index : found),
    -1,
  );
  const sending = lastSending >= 0;
  const waiting = sending && (!latest || !!latest.outcome);
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller>
        <MessageScrollerViewport aria-label="Transcript">
          <div className="pt-4.5 pb-2 md:pt-6.5">
            <MessageScrollerContent>
              {turns.map((turn, index) => {
                const last = index === turns.length - 1;
                return (
                  <MessageScrollerItem
                    key={turn.id}
                    messageId={turn.id}
                    scrollAnchor={last && !deliveries.length}
                  >
                    <div className={gutter}>
                      {/* Turns sit farther apart than the rows within them. */}
                      <article className={cn(column, index > 0 && "pt-4.5")}>
                        <OwnerMessage {...turn} createdAt={turn.startedAt} />
                        <TurnContent
                          turn={turn}
                          plans={plans}
                          onOpenPreview={preview?.open}
                          previewOrigin={previewOrigin}
                          onAnswer={
                            last && onAnswer
                              ? (prompt) =>
                                  onAnswer({ prompt, model: turn.model, effort: turn.effort })
                              : undefined
                          }
                          retry={
                            last && onRetry && turn.outcome?.status === "failed"
                              ? () => {
                                  const { prompt, model, effort, attachments } = turn;
                                  onRetry({ prompt, model, effort, attachments });
                                }
                              : undefined
                          }
                          push={push?.turnId === turn.id ? push : undefined}
                        />
                        {preview && turn.exposedApps?.length ? (
                          <ExposedApps
                            apps={turn.exposedApps}
                            running={previewLink.data ? !!previewUrl : undefined}
                            onPreview={preview.open}
                          />
                        ) : null}
                      </article>
                    </div>
                  </MessageScrollerItem>
                );
              })}
              {deliveries.map(({ key, delivery }, index) => {
                const last = index === deliveries.length - 1;
                return (
                  <MessageScrollerItem key={key} messageId={`delivery:${key}`} scrollAnchor={last}>
                    <div className={gutter}>
                      <article
                        className={cn(
                          column,
                          (turns.length > 0 || index > 0) && "pt-4.5",
                          "flex flex-col gap-3",
                        )}
                      >
                        <OwnerMessage
                          {...delivery}
                          deliveryState={
                            <DeliveryState delivery={delivery} onEditMessage={onEditMessage} />
                          }
                        />
                        {index === lastSending && waiting && !starting ? (
                          <div className="flex h-6 w-full items-center justify-start gap-2.5">
                            <Spinner variant="dot" aria-label="Agent working" />
                          </div>
                        ) : null}
                      </article>
                    </div>
                  </MessageScrollerItem>
                );
              })}
              {starting ? (
                <div className={gutter}>
                  <WorkspaceStarting sending={sending} />
                </div>
              ) : null}
              {error ? (
                <div className={gutter}>
                  <div className={column}>
                    <TranscriptNotice notice={error} tone="danger" icon={AlertCircleIcon} />
                  </div>
                </div>
              ) : null}
              {limit ? (
                <div className={gutter}>
                  <ProviderLimitNotice until={limit.until} />
                </div>
              ) : null}
            </MessageScrollerContent>
          </div>
        </MessageScrollerViewport>
        <MessageScrollerButton aria-label="Scroll to latest" />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

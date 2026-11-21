import { ArrowRight01Icon, Attachment01Icon, GithubIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import Markdown, { type Components } from "react-markdown";

import { Attachment, AttachmentMedia } from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent, CodeBlockHeader } from "@/components/ui/code-block";
import { CopyButton } from "@/components/ui/copy-button";
import { Message, MessageActions, MessageContent } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Shimmer } from "@/components/ui/shimmer";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { StatusMark } from "@/components/ui/status-mark";
import {
  ToolStep,
  ToolStepMeta,
  ToolStepTitle,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from "@/components/ui/trace";
import { cn } from "@/lib/utils";

import type { ChatTurn, ComposerSubmission } from "../chat";
import type { ProjectView } from "../model";
import { transcriptPlan, type TranscriptPlan } from "../transcript-plan";
import {
  formatSeconds,
  questionPrompts,
  stepLabel,
  stepsSummary,
  turnSteps,
  type TurnStep,
} from "../turn-steps";
import { ExposedApps } from "./exposed-apps";
import { CodeFence } from "./markdown-blocks";
import { PlanChecklist } from "./plan-checklist";
import { QuestionForm } from "./question-form";

const STARTER_IDEAS = [
  "A pre-order page for a bakery's Saturday bake",
  "A ladder for our chess club that updates after each match",
  "A calculator that splits rent by room size",
];
const column = "mx-auto w-full max-w-column";

export function TranscriptStart({ onIdea }: { onIdea: (idea: string) => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3.5 pt-4.5 pb-2 md:px-5.5 md:pt-6.5">
      <div className={`${column} my-auto flex flex-col pb-12`}>
        <h3 className="text-2xl font-semibold">What should we build?</h3>
        <p className="mt-2.5 max-w-[46ch] text-sm text-muted-foreground">
          Describe an app. The agent writes it, runs it in its own sandbox and shows it to you while
          it works.
        </p>
        <ul className="mt-6.5 border-t">
          {STARTER_IDEAS.map((idea) => (
            <li key={idea} className="border-b">
              <button
                type="button"
                className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-0.5 py-2 text-left outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onIdea(idea)}
              >
                <HugeiconsIcon
                  icon={ArrowRight01Icon}
                  strokeWidth={1.75}
                  aria-hidden
                  className="size-4 text-faint"
                />
                {idea}
              </button>
            </li>
          ))}
        </ul>
      </div>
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

const markdownComponents: Components = {
  pre({ node }) {
    const code = node?.children[0];
    if (code?.type !== "element" || code.tagName !== "code") return null;
    const language = String(code.properties.className ?? "").match(/\blanguage-(\S+)/)?.[1];
    const source = code.children
      .map((child) => (child.type === "text" ? child.value : ""))
      .join("");
    return <CodeFence code={source.replace(/\n$/, "")} language={language ?? "plaintext"} />;
  },
};

function Prose({ text }: { text: string }) {
  return (
    <div className="flex max-w-[62ch] min-w-0 flex-col gap-3 text-base leading-relaxed wrap-anywhere [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_ul]:list-disc [&_ul]:pl-6">
      <Markdown skipHtml disallowedElements={["img"]} components={markdownComponents}>
        {text}
      </Markdown>
    </div>
  );
}

function StepRow({ step, expanded }: { step: TurnStep; expanded?: boolean }) {
  const lines = step.diff?.split("\n") ?? [];
  const added = lines.filter((line) => line.startsWith("+")).length;
  const removed = lines.filter((line) => line.startsWith("-")).length;
  return (
    <ToolStep>
      <StatusMark
        status={step.status}
        size="sm"
        tone={step.status === "working" ? "ink" : "faint"}
      />
      <ToolStepTitle>
        <span className={cn(step.status === "failed" && "text-destructive")}>
          {stepLabel(step)} <code>{step.target}</code>
        </span>
      </ToolStepTitle>
      {added > 0 ? <span className="font-mono text-2xs text-success">+{added}</span> : null}
      {removed > 0 ? <span className="font-mono text-2xs text-destructive">−{removed}</span> : null}
      {step.exitCode ? (
        <span className="text-xs text-destructive">exit {step.exitCode}</span>
      ) : null}
      <ToolStepMeta>
        {step.durationMs !== undefined ? formatSeconds(step.durationMs) : ""}
      </ToolStepMeta>
      {expanded !== undefined ? (
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          strokeWidth={1.75}
          aria-hidden
          className={cn("size-3 shrink-0 text-faint", expanded && "rotate-90")}
        />
      ) : null}
    </ToolStep>
  );
}

function Step({ step }: { step: TurnStep }) {
  const [open, setOpen] = useState(false);
  const detail = step.diff || step.output;
  if (!detail) return <StepRow step={step} />;
  return (
    <TraceCollapsible open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-expanded={open}
        className="w-full cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen(!open)}
      >
        <StepRow step={step} expanded={open} />
      </button>
      {open ? (
        <CodeBlock size="sm" className="my-1.5">
          <CodeBlockHeader
            label={step.diff ? "Diff" : step.status === "working" ? "Output so far" : "Output"}
            code={detail}
          />
          <CodeBlockContent wrap className="max-h-52">
            {detail}
          </CodeBlockContent>
        </CodeBlock>
      ) : null}
    </TraceCollapsible>
  );
}

function ToolGroup({ steps, live }: { steps: TurnStep[]; live: boolean }) {
  const [override, setOverride] = useState<{ open: boolean; live: boolean }>();
  const running = steps.find((step) => step.status === "working");
  const failed = steps.filter((step) => step.status === "failed").length;
  return (
    <TraceCollapsible
      open={override?.live === live ? override.open : live}
      onOpenChange={(open) => setOverride({ open, live })}
    >
      <TraceCollapsibleTrigger>
        {running && live ? (
          <Shimmer>
            {stepLabel(running)} {running.target}
          </Shimmer>
        ) : (
          stepsSummary(steps)
        )}
        {failed ? <span className="text-destructive"> · {failed} failed</span> : null}
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        {steps.map((step) => (
          <Step key={step.id} step={step} />
        ))}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function Working({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor(Math.max(0, now - Date.parse(since)) / 1000);
  const elapsed = seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
  return (
    <div className="flex items-center gap-2 text-ui text-muted-foreground">
      {seconds >= 10 ? (
        <Shimmer>{`Working for ${elapsed}`}</Shimmer>
      ) : (
        <span
          role="status"
          aria-label="Working"
          className="size-2 rounded-full bg-muted-foreground motion-safe:animate-pulse"
        />
      )}
    </div>
  );
}

function turnChunks(turn: ChatTurn) {
  const chunks: (
    | { type: "prose"; id: string; text: string }
    | { type: "tools"; id: string; steps: TurnStep[] }
    | { type: "plan"; id: string; plan: TranscriptPlan }
    | { type: "question"; id: string; prompts: NonNullable<ReturnType<typeof questionPrompts>> }
  )[] = [];
  let checklist: Extract<(typeof chunks)[number], { type: "plan" }> | undefined;
  for (const item of turn.items) {
    const plan = transcriptPlan(item);
    if (plan) {
      if (checklist) checklist.plan = plan;
      else {
        checklist = { type: "plan", id: item.id, plan };
        chunks.push(checklist);
      }
      continue;
    }
    const prompts = questionPrompts(item);
    if (prompts) {
      chunks.push({ type: "question", id: item.id, prompts });
      continue;
    }
    if (item.kind === "assistant_message") {
      if (item.text.trim()) chunks.push({ type: "prose", id: item.id, text: item.text });
    } else {
      const steps = turnSteps([item], turn.durations);
      if (!steps.length) continue;
      const previous = chunks.at(-1);
      if (previous?.type === "tools") previous.steps.push(...steps);
      else chunks.push({ type: "tools", id: item.id, steps });
    }
  }
  return chunks;
}

const formatReset = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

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

function RepositoryCard({ repository, sha }: { repository: string; sha: string }) {
  const url = `https://github.com/${repository}`;
  return (
    <div className="flex min-w-0 items-start gap-2.5 rounded-control bg-card px-3 py-2.5 shadow-panel">
      <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <a
            className="font-mono text-xs font-semibold wrap-anywhere hover:underline"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {repository}
          </a>
          <span className="text-2xs text-muted-foreground">Public</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Pushed to GitHub ·{" "}
          <a
            className="font-mono hover:underline"
            href={`${url}/commit/${sha}`}
            target="_blank"
            rel="noreferrer"
          >
            {sha.slice(0, 7)}
          </a>
        </p>
      </div>
    </div>
  );
}

function TurnContent({
  turn,
  retry,
  push,
  onAnswer,
}: {
  turn: ChatTurn;
  retry?: () => void;
  push?: { commandId: string; repository: string; sha: string };
  onAnswer?: (answer: string) => void;
}) {
  const chunks = turnChunks(turn);
  const outcome = turn.outcome;
  let lastQuestionId: string | undefined;
  for (const chunk of chunks) if (chunk.type === "question") lastQuestionId = chunk.id;
  const reply = chunks
    .flatMap((chunk) => (chunk.type === "prose" ? [chunk.text] : []))
    .join("\n\n");
  return (
    <div className="mt-4.5 flex min-w-0 flex-col gap-3">
      {chunks.map((chunk, index) => {
        if (chunk.type === "prose") return <Prose key={chunk.id} text={chunk.text} />;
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
            <ToolGroup
              steps={chunk.steps}
              live={
                !outcome &&
                (index === chunks.length - 1 ||
                  chunk.steps.some((step) => step.status === "failed"))
              }
            />
            {push && chunk.steps.some((step) => step.id === push.commandId) ? (
              <RepositoryCard repository={push.repository} sha={push.sha} />
            ) : null}
          </div>
        );
      })}
      {!outcome ? <Working since={turn.startedAt} /> : null}
      {outcome && reply ? (
        <Message>
          <MessageActions>
            <CopyButton value={reply} label="Copy reply" tooltip />
          </MessageActions>
        </Message>
      ) : null}
      {outcome?.status === "stopped" ? (
        <p className="text-ui text-muted-foreground">
          You stopped the agent. The edits it made are still in the sandbox.
        </p>
      ) : null}
      {outcome?.status === "failed" ? (
        <div role="alert" className="flex items-center gap-2 text-ui text-destructive">
          <StatusMark status="failed" size="sm" />
          <p className="min-w-0 flex-1 wrap-anywhere">{outcome.text}</p>
          {retry ? (
            <Button type="button" variant="outline" size="xs" onClick={retry}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export type Delivery = ComposerSubmission &
  ({ state: "sending" } | { state: "failed"; error: string });

function OwnerMessage({ prompt, attachments }: ComposerSubmission) {
  return (
    <Message align="end">
      <MessageContent>
        {attachments?.length ? (
          <div
            className="flex max-w-full flex-wrap justify-end gap-2"
            aria-label="Sent attachments"
          >
            {attachments.map((file) => (
              <Attachment key={file.id} size="xs">
                <AttachmentMedia>
                  <HugeiconsIcon icon={Attachment01Icon} strokeWidth={1.75} />
                </AttachmentMedia>
                <span
                  data-slot="attachment-content"
                  className="max-w-48 truncate"
                  title={file.name}
                >
                  {file.name}
                </span>
              </Attachment>
            ))}
          </div>
        ) : null}
        {prompt ? (
          <>
            <Bubble align="end">
              <BubbleContent>{prompt}</BubbleContent>
            </Bubble>
            <MessageActions>
              <CopyButton value={prompt} label="Copy message" tooltip />
            </MessageActions>
          </>
        ) : null}
      </MessageContent>
    </Message>
  );
}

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

export function Transcript({
  turns,
  preview,
  repository,
  repositorySha,
  limit,
  delivery,
  starting,
  onRetry,
  onAnswer,
  error,
}: {
  turns: ChatTurn[];
  preview?: { projectId: string; open: () => void };
  repository?: string;
  repositorySha?: string;
  limit?: ProjectView["limit"];
  delivery?: Delivery;
  starting?: boolean;
  onRetry?: (input: ComposerSubmission) => void;
  onAnswer?: (input: ComposerSubmission) => void;
  error?: string;
}) {
  const push = findPush(turns, repository, repositorySha);
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller>
        <MessageScrollerViewport aria-label="Transcript">
          <MessageScrollerContent>
            {turns.map((turn, index) => {
              const last = index === turns.length - 1;
              return (
                <MessageScrollerItem
                  key={turn.id}
                  messageId={turn.id}
                  scrollAnchor={last && !delivery}
                >
                  <article className={column}>
                    <OwnerMessage {...turn} />
                    <TurnContent
                      turn={turn}
                      onAnswer={
                        last && onAnswer
                          ? (prompt) => onAnswer({ prompt, model: turn.model, effort: turn.effort })
                          : undefined
                      }
                      retry={
                        last && onRetry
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
                        projectId={preview.projectId}
                        onPreview={preview.open}
                      />
                    ) : null}
                  </article>
                </MessageScrollerItem>
              );
            })}
            {delivery ? (
              <MessageScrollerItem messageId="delivery" scrollAnchor>
                <article className={`${column} flex flex-col gap-1.5`}>
                  <OwnerMessage {...delivery} />
                  {delivery.state === "failed" ? (
                    <p role="alert" className="self-end text-right text-xs text-destructive">
                      {delivery.error}
                    </p>
                  ) : !starting ? (
                    <span className="self-end text-xs">
                      <Shimmer>Sending</Shimmer>
                    </span>
                  ) : null}
                </article>
              </MessageScrollerItem>
            ) : null}
            {starting ? (
              <div className={`${column} flex h-6 items-center justify-start gap-2.5`}>
                <Spinner variant="dot" aria-label="Starting workspace" />
                <Shimmer data-workspace-starting>Starting workspace</Shimmer>
              </div>
            ) : null}
            {error ? (
              <p role="alert" className={`${column} text-ui text-destructive`}>
                {error}
              </p>
            ) : null}
            {limit ? <ProviderLimitNotice until={limit.until} /> : null}
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

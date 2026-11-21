import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Markdown from "react-markdown";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import {
  Outcome,
  OutcomeActions,
  OutcomeDetail,
  OutcomeError,
  OutcomeMeta,
  OutcomeTitle,
} from "@/components/ui/outcome";
import { Shimmer } from "@/components/ui/shimmer";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusMark } from "@/components/ui/status-mark";
import {
  ToolStep,
  ToolStepMeta,
  ToolStepTitle,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from "@/components/ui/trace";

import type { TurnView, WorkspacePhase } from "../model";
import {
  activeLabel,
  formatSeconds,
  stepLabel,
  stepsSummary,
  turnProse,
  turnSteps,
} from "../turn-steps";

const STARTER_IDEAS = [
  "A pre-order page for a bakery's Saturday bake",
  "A ladder for our chess club that updates after each match",
  "A calculator that splits rent by room size",
];

const column = "mx-auto w-full max-w-column";

/** The new-thread start: a heading, one line of help and three ideas. */
export function TranscriptStart({ onIdea }: { onIdea: (idea: string) => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3.5 pt-4.5 pb-2 md:px-5.5 md:pt-6.5">
      <div className={`${column} my-auto flex flex-col pb-12`}>
        <h3 className="text-display font-semibold">What should we build?</h3>
        <p className="mt-2.5 max-w-[46ch] text-sm text-muted-foreground">
          Describe an app in a sentence or two. Doable writes it, builds it, pushes it to your
          GitHub and gives you a link you can open.
        </p>
        <ul className="mt-6.5 border-t">
          {STARTER_IDEAS.map((idea) => (
            <li key={idea} className="border-b">
              <button
                type="button"
                className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-0.5 py-2 text-left outline-none hover:text-brand-text focus-visible:ring-2 focus-visible:ring-ring"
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
        <Skeleton className="ml-auto h-10 w-[58%] rounded-bubble" />
        <Skeleton className="mt-5.5 h-3 w-[92%]" />
        <Skeleton className="mt-3 h-3 w-[84%]" />
        <Skeleton className="mt-3 h-3 w-[40%]" />
        <Skeleton className="mt-5 h-14 w-full" />
      </div>
    </div>
  );
}

function Prose({ text }: { text: string }) {
  return (
    <div className="flex max-w-[62ch] min-w-0 flex-col gap-3 text-prose wrap-anywhere [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_ul]:list-disc [&_ul]:pl-6">
      <Markdown skipHtml disallowedElements={["img"]}>
        {text}
      </Markdown>
    </div>
  );
}

function TurnSteps({ turn, live }: { turn: TurnView; live: boolean }) {
  const steps = turnSteps(turn.items);
  if (!steps.length && !live) return null;
  return (
    <TraceCollapsible defaultOpen={live}>
      <TraceCollapsibleTrigger>
        {live ? <Shimmer>{activeLabel(steps)}</Shimmer> : stepsSummary(steps)}
      </TraceCollapsibleTrigger>
      {steps.length ? (
        <TraceCollapsibleContent>
          {steps.map((step) => (
            <ToolStep key={step.id}>
              <StatusMark
                status={step.status}
                size="sm"
                tone={step.status === "working" ? "ink" : "faint"}
              />
              <ToolStepTitle>
                {stepLabel(step)} <code>{step.target}</code>
              </ToolStepTitle>
              <ToolStepMeta>
                {step.durationMs === undefined ? "" : formatSeconds(step.durationMs)}
              </ToolStepMeta>
            </ToolStep>
          ))}
        </TraceCollapsibleContent>
      ) : null}
    </TraceCollapsible>
  );
}

function TurnOutcome({
  turn,
  repository,
  live,
  onRetry,
  onShowLog,
}: {
  turn: TurnView;
  repository?: string;
  live: boolean;
  onRetry?: () => void;
  onShowLog: () => void;
}) {
  const outcome = turn.outcome;
  if (!outcome) return null;
  if (outcome.kind === "published")
    return (
      <Outcome>
        <StatusMark
          status="published"
          size={live ? "default" : "sm"}
          tone={live ? "signal" : "current"}
        />
        <OutcomeTitle>Published revision {outcome.revision}</OutcomeTitle>
        <OutcomeMeta>Built in {formatSeconds(outcome.buildMs)}</OutcomeMeta>
        {outcome.githubCommit && repository ? (
          <OutcomeDetail>
            Pushed{" "}
            <a
              className="font-mono text-code"
              href={outcome.githubCommit.url}
              target="_blank"
              rel="noreferrer"
            >
              {outcome.githubCommit.sha.slice(0, 7)}
            </a>{" "}
            to {repository}
          </OutcomeDetail>
        ) : null}
      </Outcome>
    );
  return (
    <Outcome tone="failed">
      <StatusMark
        status="failed"
        surface="soft"
        label={`Revision ${outcome.revision} did not build`}
      />
      <OutcomeTitle>Revision {outcome.revision} did not build</OutcomeTitle>
      <OutcomeMeta>
        {outcome.attempts === undefined
          ? ""
          : outcome.attempts === 1
            ? "1 attempt"
            : `${outcome.attempts} attempts`}
      </OutcomeMeta>
      <OutcomeError>{outcome.error}</OutcomeError>
      <OutcomeActions>
        <Button disabled={!onRetry} onClick={onRetry}>
          Try again
        </Button>
        <Button variant="outline" onClick={onShowLog}>
          Show build log
        </Button>
      </OutcomeActions>
    </Outcome>
  );
}

/**
 * Owner messages are sunken bubbles on the right; the assistant writes plain prose with its tool
 * line and one outcome card per turn (DESIGN.md "Transcript").
 */
export type Delivery =
  | { prompt: string; state: "sending" }
  | { prompt: string; state: "failed"; error: string };

function DeliveryNote({ delivery }: { delivery: Delivery }) {
  return delivery.state === "sending" ? (
    <span className="self-end text-xs">
      <Shimmer>Sending</Shimmer>
    </span>
  ) : (
    <p role="alert" className="self-end text-right text-xs text-destructive">
      Not delivered. {delivery.error}
    </p>
  );
}

export function Transcript({
  turns,
  phase,
  repository,
  delivery,
  onRetry,
  onShowLog,
}: {
  turns: TurnView[];
  /** A prompt on its way, or one that failed to reach the runtime. */
  delivery?: Delivery;
  phase: WorkspacePhase;
  repository?: string;
  /** Sends a failed turn's prompt again; absent while sending is unavailable. */
  onRetry?: (turn: TurnView) => void;
  onShowLog: () => void;
}) {
  const latest = turns.at(-1);
  // A prompt whose turn already exists carries its delivery note; otherwise it gets its own bubble.
  const orphan = delivery && latest?.prompt !== delivery.prompt ? delivery : undefined;
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller>
        <MessageScrollerViewport aria-label="Transcript">
          <MessageScrollerContent>
            {turns.map((turn, index) => {
              const running = turn.status === "running";
              const last = index === turns.length - 1;
              return (
                <MessageScrollerItem key={turn.id} messageId={turn.id} scrollAnchor={last}>
                  <article className={column}>
                    <Message align="end">
                      <Bubble align="end">
                        <BubbleContent>{turn.prompt}</BubbleContent>
                      </Bubble>
                    </Message>
                    {last && delivery?.state === "failed" && !orphan ? (
                      <DeliveryNote delivery={delivery} />
                    ) : null}
                    <div className="mt-4.5 flex flex-col gap-3">
                      {running && last && phase === "waking" ? (
                        <div>
                          <Shimmer>Waking the sandbox</Shimmer>
                          <small className="mt-0.5 block text-xs text-faint">
                            This takes about ten seconds after a pause. Your files are still there.
                          </small>
                        </div>
                      ) : (
                        <>
                          {turnProse(turn.items).map(({ id, text }) => (
                            <Prose key={id} text={text} />
                          ))}
                          <TurnSteps turn={turn} live={running} />
                          <TurnOutcome
                            turn={turn}
                            repository={repository}
                            live={last && turn.status === "published"}
                            onRetry={onRetry ? () => onRetry(turn) : undefined}
                            onShowLog={onShowLog}
                          />
                        </>
                      )}
                    </div>
                  </article>
                </MessageScrollerItem>
              );
            })}
            {orphan ? (
              <MessageScrollerItem messageId="delivery" scrollAnchor>
                <article className={`${column} flex flex-col gap-1.5`}>
                  <Message align="end">
                    <Bubble align="end">
                      <BubbleContent>{orphan.prompt}</BubbleContent>
                    </Bubble>
                  </Message>
                  <DeliveryNote delivery={orphan} />
                </article>
              </MessageScrollerItem>
            ) : null}
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

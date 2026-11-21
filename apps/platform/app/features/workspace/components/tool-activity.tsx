import {
  ComputerTerminal01Icon,
  File01Icon,
  Folder01Icon,
  Globe02Icon,
  Image01Icon,
  PencilEdit02Icon,
  Search01Icon,
  Task01Icon,
  UserGroupIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { PatchDiff } from "@pierre/diffs/react";
import { Fragment, useState, useSyncExternalStore, type ReactNode } from "react";
import { z } from "zod";

import { useTheme } from "@/components/theme-context";
import { CopyButton } from "@/components/ui/copy-button";
import { Shimmer } from "@/components/ui/shimmer";
import {
  ToolMetaLine,
  ToolSection,
  ToolStep,
  ToolStepContent,
  ToolStepError,
  ToolStepList,
  ToolStepMedia,
  ToolStepMeta,
  ToolStepStatus,
  ToolStepTitle,
  ToolStepTrigger,
} from "@/components/ui/trace";

import {
  compactPath,
  fileChangeLineCounts,
  formatDuration,
  summarizeToolActivity,
  summarizeToolPayload,
  toolActivityCategory,
  toolActivityStatus,
  toolCallErrorMessage,
  type ToolActivityCategory,
  type ToolActivityItem,
  type ToolActivityStatus,
} from "../turn-steps";
import { TranscriptEventDisclosure } from "./transcript-event";

const categoryIcons = {
  read: File01Icon,
  search: Search01Icon,
  list: Folder01Icon,
  command: ComputerTerminal01Icon,
  edit: PencilEdit02Icon,
  web: Globe02Icon,
  image: Image01Icon,
  agent: UserGroupIcon,
  task: Task01Icon,
  tool: Wrench01Icon,
} satisfies Record<ToolActivityCategory, IconSvgElement>;

/**
 * Agent work in the transcript. Collapsed, tool steps read as one muted sentence (a lone
 * step as its verb and target); opened, they list step rows with their details.
 */
export function ToolActivityGroupView({
  items,
  endedAt,
}: {
  items: readonly ToolActivityItem[];
  /** When the next item of the turn was recorded, or the turn ended. */
  endedAt?: string;
}) {
  const [open, setOpen] = useState(false);
  const only = items.length === 1 ? items[0] : undefined;
  if (!items.length) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {only ? (
        <ToolStepList>
          <ToolStepView item={only} />
        </ToolStepList>
      ) : (
        <ToolGroupDisclosure steps={items} endedAt={endedAt} open={open} onOpenChange={setOpen} />
      )}
    </div>
  );
}

// One shared 1s clock for the running turn's elapsed label; it stops with no subscribers.
let clockNow = 0;
let clockTimer: ReturnType<typeof setInterval> | undefined;
const clockListeners = new Set<() => void>();

function subscribeClock(notify: () => void) {
  clockListeners.add(notify);
  if (!clockTimer) {
    clockNow = Date.now();
    clockTimer = setInterval(() => {
      clockNow = Date.now();
      for (const listener of clockListeners) listener();
    }, 1000);
  }
  return () => {
    clockListeners.delete(notify);
    if (clockListeners.size === 0 && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}

function wholeSeconds(ms: number) {
  return formatDuration(Math.max(1, Math.round(ms / 1000)) * 1000);
}

/** A short turn needs no clock; a long one reads as stuck without one. */
const TURN_CLOCK_AFTER_MS = 10_000;

/** The running turn's one clock, “Working for 2m 10s”, from its start; nothing for 10s. */
export function TurnWorkingFor({ since }: { since: string }) {
  const now = useSyncExternalStore(
    subscribeClock,
    () => clockNow || null,
    () => null,
  );
  const elapsed = now === null ? 0 : now - Date.parse(since);
  if (!(elapsed >= TURN_CLOCK_AFTER_MS)) return null;
  return (
    <Shimmer className="shrink-0 whitespace-nowrap">Working for {wholeSeconds(elapsed)}</Shimmer>
  );
}

function toolGroupPresentation(steps: readonly ToolActivityItem[], endedAt: string | undefined) {
  const summary = summarizeToolActivity(steps);
  const running = summary.status === "running";
  const sentence = summary.headerParts.join(", ");
  const startedAt = Date.parse(steps[0]?.createdAt ?? "");
  const finishedAt = endedAt ? Date.parse(endedAt) : Number.NaN;
  let label = sentence;
  if (!running && Number.isFinite(startedAt) && finishedAt >= startedAt)
    label = `Worked for ${wholeSeconds(finishedAt - startedAt)}`;
  return { failedCount: summary.failedCount, label, running, sentence };
}

/**
 * A turn's work collapsed under a centered divider: “Worked for 7s”. While it runs it shimmers
 * the summary sentence (“Running 2 commands”); the turn's one clock sits under the transcript.
 * Without a measured end it reads as that sentence. Opened, the steps sit on a timeline rail.
 */
function ToolGroupDisclosure({
  steps,
  endedAt,
  open,
  onOpenChange,
}: {
  steps: readonly ToolActivityItem[];
  endedAt?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { failedCount, label, running, sentence } = toolGroupPresentation(steps, endedAt);
  return (
    <TranscriptEventDisclosure
      title={sentence}
      variant="divider"
      open={open}
      onOpenChange={onOpenChange}
      contentClassName="mt-1"
      label={
        <>
          {running ? <Shimmer>{label}</Shimmer> : <span className="truncate">{label}</span>}
          {failedCount > 0 ? (
            <span className="shrink-0 text-danger">· {failedCount} failed</span>
          ) : null}
        </>
      }
    >
      <ToolStepList>
        {steps.map((item) => (
          <ToolStepView key={item.id} item={item} />
        ))}
      </ToolStepList>
    </TranscriptEventDisclosure>
  );
}

/** Running and finished verbs for one step, or null when the label already says it. */
function stepVerbs(category: ToolActivityCategory) {
  switch (category) {
    case "read":
      return ["Reading", "Read"] as const;
    case "search":
      return ["Searching", "Searched"] as const;
    case "list":
      return ["Listing", "Listed"] as const;
    case "web":
      return ["Fetching", "Fetched"] as const;
    case "image":
      return ["Viewing", "Viewed"] as const;
    case "command":
      return ["Running", "Ran"] as const;
    case "edit":
      return ["Editing", "Edited"] as const;
    default:
      return null;
  }
}

// Exact argument names harnesses use for the target of a native tool.
const ToolTargetSchema = z
  .object({
    file_path: z.string().min(1),
    filePath: z.string().min(1),
    path: z.string().min(1),
    pattern: z.string().min(1),
    url: z.string().min(1),
    query: z.string().min(1),
    command: z.string().min(1),
  })
  .partial()
  .passthrough()
  .transform(
    (input) =>
      input.file_path ??
      input.filePath ??
      input.path ??
      input.pattern ??
      input.url ??
      input.query ??
      input.command ??
      null,
  );

/** The command's first line, without a leading `cd <dir> &&`; the row truncates it. */
function commandTarget(command: string) {
  const firstLine = command.trim().split("\n", 1)[0]?.trim() ?? "";
  const segment = firstLine.replace(/^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*&&\s*/, "");
  return compactPath(segment.replace(/\s+/g, " ")) || null;
}

function toolTarget(item: Extract<ToolActivityItem, { kind: "tool_call" }>) {
  const target = ToolTargetSchema.safeParse(item.input).data ?? null;
  return target && compactPath(target);
}

/** A step reads as a verb and its target: “Read  src/auth/refresh.ts”. */
function stepPresentation(item: ToolActivityItem) {
  const summary = summarizeToolActivity([item]);
  const status = toolActivityStatus(item);
  const target =
    item.kind === "command"
      ? commandTarget(item.command)
      : item.kind === "file_change"
        ? item.changes.map((change) => compactPath(change.path)).join(", ") || null
        : summary.category === "image"
          ? (toolTarget(item)?.split("/").at(-1) ?? null)
          : toolTarget(item);
  const verbs = stepVerbs(summary.category);
  if (summary.category === "tool" && item.kind === "tool_call")
    return { verb: status === "running" ? "Using" : "Used", target: item.tool };
  if (summary.category === "agent")
    return { verb: status === "running" ? "Running agent" : "Ran agent", target };
  if (!verbs) return { verb: summary.label, target: null };
  if (item.kind === "command" && item.exitCode === 130) return { verb: "Stopped", target };
  // The status glyph and error line carry failure; the verb says what was attempted.
  const verb =
    status === "declined"
      ? "Skipped"
      : status === "proposed"
        ? "Proposed"
        : (fileChangeVerb(item, status === "running") ?? verbs[status === "running" ? 0 : 1]);
  return { verb, target };
}

/** A change that only creates or only deletes files says so instead of "Edited". */
function fileChangeVerb(item: ToolActivityItem, running: boolean) {
  if (item.kind !== "file_change" || item.changes.length === 0) return null;
  if (item.changes.every((change) => change.kind === "delete"))
    return running ? "Deleting" : "Deleted";
  if (item.changes.every((change) => change.kind === "add"))
    return running ? "Creating" : "Created";
  return null;
}

const ResultListSchema = z.array(z.unknown());

/** Trailing facts the transcript recorded: exit code, result count, line counts, duration. */
function stepMeta(item: ToolActivityItem): ReactNode[] {
  const meta: ReactNode[] = [];
  if (item.kind === "command") {
    // A zero exit is the success glyph's job; only a failure code earns the space.
    if (item.exitCode === 130) meta.push("stopped");
    else if (item.exitCode !== null && item.exitCode !== 0)
      meta.push(
        <span key="exit" className="text-danger/80">
          exit {item.exitCode}
        </span>,
      );
    if (item.durationMs !== null && item.durationMs > 0 && item.status !== "running")
      meta.push(formatDuration(item.durationMs));
  } else if (item.kind === "file_change") {
    if (item.changes.length > 1) meta.push(`${item.changes.length} files`);
    const diffs = item.changes.filter((change) => change.diff);
    if (diffs.length) {
      const { added, removed } = diffs.map(fileChangeLineCounts).reduce((total, counts) => ({
        added: total.added + counts.added,
        removed: total.removed + counts.removed,
      }));
      meta.push(
        <span
          key="lines"
          className="flex gap-1"
          title={`${added} ${added === 1 ? "line" : "lines"} added, ${removed} removed`}
        >
          <span className="text-success">+{added}</span>
          <span className="text-danger">−{removed}</span>
        </span>,
      );
    }
  } else {
    const category = toolActivityCategory(item);
    const results = ResultListSchema.safeParse(item.output);
    if ((category === "search" || category === "web") && results.success)
      meta.push(`${results.data.length} ${results.data.length === 1 ? "result" : "results"}`);
  }
  return meta;
}

/** The last output line, skipping the `$ command` echoes package scripts print. */
function lastLine(text: string) {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  let line = lines.at(-1);
  for (let index = lines.length - 1; index >= 0; index--) {
    if (!lines[index]!.trimStart().startsWith("$ ")) {
      line = lines[index];
      break;
    }
  }
  return line?.trim().slice(0, 300) ?? null;
}

/** The line a failed step shows while collapsed. */
function stepError(item: ToolActivityItem, status: ToolActivityStatus) {
  if (status !== "failed") return null;
  if (item.kind === "command")
    return (
      lastLine(item.output) ?? (item.exitCode !== null ? `Exited with code ${item.exitCode}` : null)
    );
  if (item.kind === "tool_call") {
    const message = toolCallErrorMessage(item);
    if (message) return lastLine(message);
    const output = summarizeToolPayload(item.output);
    return output ? lastLine(output.slice(0, 2000)) : null;
  }
  return null;
}

const statusGlyphs = {
  running: { status: "running", label: "Running" },
  completed: { status: "success", label: "Done" },
  stopped: { status: "neutral", label: "Stopped" },
  failed: { status: "failed", label: "Failed" },
  declined: { status: "neutral", label: "Skipped" },
  proposed: { status: "neutral", label: "Proposed" },
} as const satisfies Record<
  ToolActivityStatus,
  { status: "running" | "success" | "failed" | "neutral"; label: string }
>;

function StepRowContent({ item }: { item: ToolActivityItem }) {
  const { verb, target } = stepPresentation(item);
  const status = toolActivityStatus(item);
  const meta = stepMeta(item);
  const glyph = statusGlyphs[status];
  return (
    <>
      <ToolStepMedia>
        <HugeiconsIcon icon={categoryIcons[toolActivityCategory(item)]} strokeWidth={1.75} />
      </ToolStepMedia>
      <ToolStepTitle verb={verb} target={target} running={status === "running"} />
      {meta.length ? (
        <ToolStepMeta>
          {meta.map((entry, index) => (
            <Fragment key={index}>
              {index > 0 ? <span aria-hidden="true">·</span> : null}
              {entry}
            </Fragment>
          ))}
        </ToolStepMeta>
      ) : null}
      <ToolStepStatus status={glyph.status} label={glyph.label} />
    </>
  );
}

/**
 * One step as a single line, its icon then verb and target, shimmering while it runs: a race
 * lane's live step.
 */
export function ToolStepLine({ item }: { item: ToolActivityItem }) {
  const { verb, target } = stepPresentation(item);
  return (
    <>
      <HugeiconsIcon
        icon={categoryIcons[toolActivityCategory(item)]}
        strokeWidth={1.75}
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <ToolStepTitle
        verb={verb}
        target={target}
        running={toolActivityStatus(item) === "running"}
        title={target ? `${verb} ${target}` : verb}
      />
    </>
  );
}

function stepTitle(item: ToolActivityItem) {
  const { verb, target } = stepPresentation(item);
  return target ? `${verb} ${target}` : verb;
}

/** One step row; it opens to its input and output without moving the row. */
function ToolStepView({ item }: { item: ToolActivityItem }) {
  const [open, setOpen] = useState(false);
  const error = stepError(item, toolActivityStatus(item));
  return (
    <ToolStep open={open} onOpenChange={setOpen}>
      <ToolStepTrigger title={stepTitle(item)}>
        <StepRowContent item={item} />
        {error ? <ToolStepError>{error}</ToolStepError> : null}
      </ToolStepTrigger>
      <ToolStepContent>
        <StepDetails item={item} />
      </ToolStepContent>
    </ToolStep>
  );
}

function CopyAction({ value, label }: { value: string; label: string }) {
  return <CopyButton value={value} label={label} tooltip size="icon-xs" />;
}

const FlatInputSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .refine((input) => {
    const keys = Object.keys(input);
    return keys.length > 0 && keys.length <= 12;
  });

/** Flat arguments read as a key/value list; anything else as JSON. */
function InputValue({ item }: { item: Extract<ToolActivityItem, { kind: "tool_call" }> }) {
  const flat = FlatInputSchema.safeParse(item.input);
  if (flat.success)
    return (
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {Object.entries(flat.data).map(([key, value]) => (
          <Fragment key={key}>
            <dt className="text-muted-foreground">{key}</dt>
            <dd className="min-w-0 wrap-anywhere">{String(value)}</dd>
          </Fragment>
        ))}
      </dl>
    );
  return summarizeToolPayload(item.input);
}

function StepDetails({ item }: { item: ToolActivityItem }) {
  if (item.kind === "file_change") return <FileChangeDetails item={item} />;
  if (item.kind === "command") return <CommandStepDetails item={item} />;
  return <ToolCallDetails item={item} />;
}

function CommandStepDetails({ item }: { item: Extract<ToolActivityItem, { kind: "command" }> }) {
  const hasMeta =
    Boolean(item.cwd) ||
    item.exitCode !== null ||
    (item.durationMs !== null && item.durationMs > 0);
  return (
    <>
      <ToolSection
        label="Command"
        action={<CopyAction value={item.command} label="Copy command" />}
      >
        {item.command}
      </ToolSection>
      {item.output ? (
        <ToolSection label="Output" action={<CopyAction value={item.output} label="Copy output" />}>
          {item.output}
        </ToolSection>
      ) : (
        <p>{item.status === "running" ? "Waiting for output" : "No output"}</p>
      )}
      {hasMeta ? (
        <ToolMetaLine>
          {item.cwd && (
            <span className="min-w-0 truncate font-mono" title={item.cwd}>
              {item.cwd}
            </span>
          )}
          {item.exitCode !== null && (
            <span className={item.exitCode !== 0 ? "text-danger" : undefined}>
              Exit {item.exitCode}
            </span>
          )}
          {item.durationMs !== null && item.durationMs > 0 && (
            <span>{formatDuration(item.durationMs)}</span>
          )}
        </ToolMetaLine>
      ) : null}
    </>
  );
}

function ToolCallDetails({ item }: { item: Extract<ToolActivityItem, { kind: "tool_call" }> }) {
  const failed = toolActivityStatus(item) === "failed";
  // The transcript already bounds stored payloads. Reveal the complete stored value, with
  // scrolling, rather than silently clipping arguments or results.
  const input = summarizeToolPayload(item.input);
  const output = summarizeToolPayload(item.output);
  return (
    <>
      {input !== null && (
        <ToolSection label="Input" action={<CopyAction value={input} label="Copy input" />}>
          <InputValue item={item} />
        </ToolSection>
      )}
      {output !== null && (
        <ToolSection
          label={failed ? "Error" : "Result"}
          tone={failed ? "danger" : "default"}
          action={<CopyAction value={output} label={failed ? "Copy error" : "Copy result"} />}
        >
          {output}
        </ToolSection>
      )}
      {input === null && output === null && (
        <p>{item.status === "running" ? "Waiting for details" : "No additional details"}</p>
      )}
      <ToolMetaLine>
        <span className="font-mono break-all">{item.tool}</span>
      </ToolMetaLine>
    </>
  );
}

function splitPatchFiles(patch: string): string[] {
  if (!patch.includes("diff --git ")) return [];
  return patch.split(/^(?=diff --git )/m).filter((section) => section.trim() !== "");
}

function FileChangeDetails({ item }: { item: Extract<ToolActivityItem, { kind: "file_change" }> }) {
  const { resolvedTheme } = useTheme();
  const diffTheme = resolvedTheme === "light" ? "pierre-light" : "pierre-dark";
  return (
    <>
      {item.changes.map((change) => {
        const patches = change.diff ? splitPatchFiles(change.diff) : [];
        return (
          <div key={change.path} className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 font-mono break-all text-foreground">
                {compactPath(change.path)}
              </span>
              <span className="shrink-0">{change.kind}</span>
            </div>
            {change.diff &&
              (patches.length === 0 ? (
                <ToolSection label="Diff">{change.diff}</ToolSection>
              ) : (
                patches.map((patch, index) => (
                  <div
                    key={`${change.path}:${index}`}
                    className="max-h-64 overflow-auto rounded-xl shadow-panel"
                  >
                    <PatchDiff
                      patch={patch}
                      options={{ theme: diffTheme }}
                      renderCustomHeader={() => null}
                      className="text-xs"
                    />
                  </div>
                ))
              ))}
          </div>
        );
      })}
    </>
  );
}

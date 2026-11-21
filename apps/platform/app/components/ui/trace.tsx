import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import * as React from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Shimmer } from "@/components/ui/shimmer";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";

function Trace({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="trace"
      className={cn("flex w-full min-w-0 flex-col gap-0.5 text-sm leading-relaxed", className)}
      {...props}
    />
  );
}

function TraceIcon({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="trace-icon"
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [[data-slot=trace-title]~&]:-ml-1",
        className,
      )}
      {...props}
    />
  );
}

type ControlledCollapsible = Omit<React.ComponentProps<typeof Collapsible>, "asChild" | "open"> &
  (
    | { open?: undefined }
    | {
        open: boolean;
        onOpenChange: NonNullable<React.ComponentProps<typeof Collapsible>["onOpenChange"]>;
      }
  );

function TraceCollapsible({ className, ...props }: ControlledCollapsible) {
  return (
    <Collapsible
      data-slot="trace-collapsible"
      className={cn("flex w-full min-w-0 flex-col", className)}
      {...props}
    />
  );
}

function TraceCollapsibleTrigger({
  className,
  children,
  variant = "line",
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleTrigger>, "asChild"> & {
  /**
   * `divider`: a centered label on a full-width hairline, for a turn's collapsed work.
   * `notice`: a one-line run of transcript notices at notice size, its text truncating.
   */
  variant?: "line" | "divider" | "notice";
}) {
  return (
    <CollapsibleTrigger
      data-slot="trace-collapsible-trigger"
      data-variant={variant}
      className={cn(
        "group/trace-collapsible-trigger flex min-w-0 cursor-pointer items-center text-left text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        variant === "line" &&
          "-mx-1 w-fit max-w-full gap-1.5 rounded-sm px-1 text-sm leading-relaxed max-md:min-h-11",
        variant === "notice" &&
          "-mx-1 w-full gap-2 rounded-sm px-1 text-ui hover:text-foreground max-md:min-h-11 [&>svg]:size-3.5 [&>svg]:shrink-0 motion-safe:transition-colors",
        variant === "divider" &&
          "min-h-7 w-full gap-2 rounded-md text-xs tabular-nums before:h-px before:min-w-6 before:flex-1 before:bg-border after:h-px after:min-w-6 after:flex-1 after:bg-border hover:text-foreground max-md:min-h-11 motion-safe:transition-colors",
        className,
      )}
      {...props}
    >
      {variant === "divider" ? (
        <span className="flex min-w-0 items-center gap-1.5 truncate">{children}</span>
      ) : (
        children
      )}
      <TraceIcon
        className={cn(
          "text-faint-foreground transition-[opacity,rotate] duration-150 ease-out group-aria-expanded/trace-collapsible-trigger:rotate-90 motion-reduce:transition-opacity",
          variant !== "divider" &&
            "opacity-0 group-hover/trace-collapsible-trigger:opacity-100 group-focus-visible/trace-collapsible-trigger:opacity-100 group-aria-expanded/trace-collapsible-trigger:opacity-100 pointer-coarse:opacity-100",
          variant === "divider" && "-ms-1 size-3.5 [&_svg:not([class*='size-'])]:size-3.5",
        )}
      >
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} />
      </TraceIcon>
    </CollapsibleTrigger>
  );
}

function TraceCollapsibleContent({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleContent>, "asChild">) {
  return (
    <CollapsibleContent data-slot="trace-collapsible-content" className="min-w-0" {...props}>
      <div
        data-slot="trace-collapsible-content-inner"
        className={cn(
          "mt-2 mb-1 min-w-0 text-sm leading-relaxed break-words text-muted-foreground",
          className,
        )}
      >
        {children}
      </div>
    </CollapsibleContent>
  );
}

/* ---- Tool steps (Arc `tool-call` rows): the opened view of a tool group ---- */

/**
 * Steps on a timeline rail (AI Elements chain-of-thought): each icon is joined to its
 * neighbours by a hairline that also runs past opened details. The negative inline margin
 * lines the icons up with the transcript's text edge while rows keep their hover plate.
 */
function ToolStepList({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="tool-step-list"
      className={cn("-mx-2 flex min-w-0 flex-col", className)}
      {...props}
    />
  );
}

/*
 * Row geometry. Desktop rows are 28px; narrow screens keep a 44px hit area. A failed row
 * puts its error line inside that same area instead of adding a third line. `--rail-top`
 * is the icon's top edge, which the rail segments stop short of.
 */
const toolStepRail =
  "relative [--rail-top:6px] max-md:[--rail-top:14px] max-md:has-[[data-slot=tool-step-error]]:[--rail-top:6px] [[data-slot=tool-step-list]>&]:before:absolute [[data-slot=tool-step-list]>&]:before:start-4 [[data-slot=tool-step-list]>&]:before:top-0 [[data-slot=tool-step-list]>&]:before:h-[calc(var(--rail-top)-2px)] [[data-slot=tool-step-list]>&]:before:w-px [[data-slot=tool-step-list]>&]:before:-translate-x-1/2 [[data-slot=tool-step-list]>&]:before:bg-border [[data-slot=tool-step-list]>&]:after:absolute [[data-slot=tool-step-list]>&]:after:start-4 [[data-slot=tool-step-list]>&]:after:top-[calc(var(--rail-top)+18px)] [[data-slot=tool-step-list]>&]:after:bottom-0 [[data-slot=tool-step-list]>&]:after:w-px [[data-slot=tool-step-list]>&]:after:-translate-x-1/2 [[data-slot=tool-step-list]>&]:after:bg-border first:before:hidden last:after:hidden";

/** One step row; it opens to its details. */
function ToolStep({ className, ...props }: ControlledCollapsible) {
  return (
    <Collapsible
      data-slot="tool-step"
      className={cn(
        "flex w-full min-w-0 flex-col",
        toolStepRail,
        // Open, the step is one card: its row is the header, its details the body.
        "data-[state=open]:my-1 data-[state=open]:rounded-lg data-[state=open]:bg-surface-sunken data-[state=open]:shadow-panel [[data-slot=tool-step-list]>&]:data-[state=open]:after:hidden [[data-slot=tool-step-list]>&]:data-[state=open]:before:hidden",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A fixed grid so every row's columns line up: icon | verb and target | meta | status.
 * The target truncates first; meta and status never move.
 */
function ToolStepTrigger({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleTrigger>, "asChild">) {
  return (
    <CollapsibleTrigger
      data-slot="tool-step-trigger"
      className={cn(
        "group/tool-step grid min-h-7 w-full min-w-0 cursor-pointer grid-cols-[1rem_minmax(0,1fr)_auto_1rem] items-center gap-x-2.5 rounded-md px-2 py-1.25 text-left text-ui outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:rounded-t-lg aria-expanded:rounded-b-none max-md:min-h-11 max-md:py-3.25 max-md:has-[[data-slot=tool-step-error]]:py-1.25 motion-safe:transition-colors",
        className,
      )}
      {...props}
    >
      {children}
    </CollapsibleTrigger>
  );
}

/** 16px category icon or harness mark. */
function ToolStepMedia({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="tool-step-media"
      aria-hidden="true"
      className={cn(
        "col-start-1 row-start-1 flex size-4 shrink-0 items-center justify-center text-muted-foreground group-hover/tool-step:text-foreground [&_svg:not([class*='size-'])]:size-4 motion-safe:transition-colors",
        className,
      )}
      {...props}
    />
  );
}

/** Verb in foreground, target in mono; the target truncates first. */
function ToolStepTitle({
  verb,
  target,
  running = false,
  className,
  ...props
}: Omit<React.ComponentProps<"span">, "children"> & {
  verb: React.ReactNode;
  target?: React.ReactNode;
  running?: boolean;
}) {
  return (
    <span
      data-slot="tool-step-title"
      className={cn(
        "col-start-2 row-start-1 flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap",
        className,
      )}
      {...props}
    >
      {/* A verb without a target is the whole label; it truncates instead of clipping. */}
      <span className={cn("text-foreground", target ? "shrink-0" : "min-w-0 truncate")}>
        {running ? <Shimmer>{verb}</Shimmer> : verb}
      </span>
      {target ? (
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{target}</span>
      ) : null}
    </span>
  );
}

function ToolStepMeta({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="tool-step-meta"
      className={cn(
        "col-start-3 row-start-1 flex shrink-0 items-center justify-end gap-1.5 text-xs whitespace-nowrap text-faint-foreground tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

/** Spinner, success check or danger alert, with a word for assistive technology. */
function ToolStepStatus({
  status,
  label,
}: {
  status: "running" | "success" | "failed" | "neutral";
  label: string;
}) {
  return (
    <span className="col-start-4 row-start-1 flex size-4 items-center justify-center">
      <StatusBadge data-slot="tool-step-status" tone={status === "failed" ? "danger" : status}>
        <span className="sr-only">{label}</span>
      </StatusBadge>
    </span>
  );
}

/** The one error line a failed row shows under its title; the full text is in its details. */
function ToolStepError({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="tool-step-error"
      className={cn(
        "col-span-3 col-start-2 row-start-2 block min-w-0 truncate text-xs leading-4 text-danger/80",
        className,
      )}
      {...props}
    />
  );
}

function ToolStepContent({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleContent>, "asChild">) {
  return (
    <CollapsibleContent data-slot="tool-step-content" className="w-full min-w-0" {...props}>
      <div
        className={cn(
          // Sections stack inside the open card, divided by hairlines; notes and meta align with
          // the row's icon.
          "flex min-w-0 flex-col divide-y divide-border border-t border-border text-xs text-muted-foreground [&>:not([data-slot=tool-section])]:px-2 [&>:not([data-slot=tool-section])]:py-2",
          className,
        )}
      >
        {children}
      </div>
    </CollapsibleContent>
  );
}

/**
 * A labelled raw value inside step details: Command, Output, Result or Error. Mono 12px;
 * long lines scroll inside the block, never the page.
 */
function ToolSection({
  label,
  action,
  tone = "default",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "aria-label"> & {
  label: string;
  action?: React.ReactNode;
  tone?: "default" | "danger";
}) {
  return (
    <section
      data-slot="tool-section"
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col last:rounded-b-lg",
        tone === "danger" && "bg-danger/5",
        className,
      )}
      {...props}
    >
      <div className="flex h-7 shrink-0 items-center justify-between gap-2 ps-2 pe-1 pt-1 text-xs text-muted-foreground">
        <span className={cn(tone === "danger" && "text-danger")}>{label}</span>
        {action}
      </div>
      <div
        data-slot="tool-section-value"
        tabIndex={0}
        className="max-h-64 min-w-0 overflow-auto px-2 pt-0.5 pb-2.5 font-mono text-xs leading-5 whitespace-pre text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        {children}
      </div>
    </section>
  );
}

/** Muted facts about a step (cwd, exit code, duration), joined by gaps. */
function ToolMetaLine({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="tool-meta-line"
      className={cn(
        "flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

export {
  Trace,
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
  ToolStepList,
  ToolStep,
  ToolStepTrigger,
  ToolStepMedia,
  ToolStepTitle,
  ToolStepMeta,
  ToolStepStatus,
  ToolStepError,
  ToolStepContent,
  ToolSection,
  ToolMetaLine,
};

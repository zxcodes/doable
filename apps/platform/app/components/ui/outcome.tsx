import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * One card per finished turn (DESIGN.md "Outcome card"): a status mark, the result, metadata on
 * the right, and an optional detail line, error and actions underneath.
 */
function Outcome({
  className,
  tone = "default",
  ...props
}: React.ComponentProps<"div"> & { tone?: "default" | "failed" }) {
  return (
    <div
      data-slot="outcome"
      data-tone={tone}
      className={cn(
        "grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-0.5 rounded-control border px-3.5 py-3 text-ui",
        tone === "failed" && "border-destructive/35 bg-destructive-soft",
        className,
      )}
      {...props}
    />
  );
}

function OutcomeTitle({ className, ...props }: React.ComponentProps<"strong">) {
  return <strong data-slot="outcome-title" className={cn("font-semibold", className)} {...props} />;
}

function OutcomeMeta({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="outcome-meta"
      className={cn("text-xs text-faint tabular-nums", className)}
      {...props}
    />
  );
}

/** The line under the title, such as where the commit was pushed. Links use the signal text. */
function OutcomeDetail({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="outcome-detail"
      className={cn(
        "col-start-2 col-end-[-1] text-xs text-muted-foreground [&_a]:text-brand-text [&_a]:underline [&_a]:underline-offset-2",
        className,
      )}
      {...props}
    />
  );
}

function OutcomeError({ className, ...props }: React.ComponentProps<"pre">) {
  return (
    <pre
      data-slot="outcome-error"
      className={cn(
        "col-span-full mt-2 mb-0.5 rounded-code bg-panel px-3 py-2.5 font-mono text-xs leading-[1.55] wrap-anywhere whitespace-pre-wrap",
        className,
      )}
      {...props}
    />
  );
}

function OutcomeActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="outcome-actions"
      className={cn("col-span-full mt-2 flex gap-2", className)}
      {...props}
    />
  );
}

export { Outcome, OutcomeTitle, OutcomeMeta, OutcomeDetail, OutcomeError, OutcomeActions };

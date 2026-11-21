import type { ComponentProps, ReactNode } from "react";

import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
} from "@/components/ui/trace";
import { cn } from "@/lib/utils";

/** Text-only events share the transcript's alignment and type size. */
export function TranscriptEvent({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <Trace data-slot="transcript-event" className={cn("min-w-0", className)} {...props}>
      {children}
    </Trace>
  );
}

/** An event whose sentence is the disclosure trigger; details open beneath it. */
export function TranscriptEventDisclosure({
  label,
  title,
  open,
  onOpenChange,
  contentClassName,
  variant,
  children,
}: {
  label: ReactNode;
  title?: string;
  /** `divider` centers the label on a hairline (a turn's collapsed work). */
  variant?: "line" | "divider";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <TranscriptEvent>
      <TraceCollapsible open={open} onOpenChange={onOpenChange}>
        <TraceCollapsibleTrigger title={title} variant={variant}>
          {label}
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className={contentClassName}>{children}</TraceCollapsibleContent>
      </TraceCollapsible>
    </TranscriptEvent>
  );
}

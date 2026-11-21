import * as React from "react";

import { cn } from "@/lib/utils";

function Message({
  className,
  align = "start",
  ...props
}: React.ComponentProps<"div"> & { align?: "start" | "end" }) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn(
        "group/message relative flex w-full min-w-0 gap-2 text-sm leading-relaxed data-[align=end]:flex-row-reverse",
        className,
      )}
      {...props}
    />
  );
}

function MessageContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-content"
      className={cn(
        "flex w-full min-w-0 flex-col gap-2.5 wrap-break-word group-data-[align=end]/message:items-end",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A message's actions, revealed on hover and keyboard focus (and kept while a menu is open).
 * Messages end with them: a plain row under the last line, aligned with the text, that keeps its
 * space so revealing it never moves the transcript. Touch screens have no hover, so they are
 * always shown.
 */
function MessageActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-actions"
      className={cn(
        "z-10 flex w-fit items-center gap-0.5 text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5",
        "pointer-fine:opacity-0 pointer-fine:transition-opacity pointer-fine:duration-150 pointer-fine:group-hover/message:opacity-100 pointer-fine:group-focus-within/message:opacity-100 pointer-fine:has-aria-expanded:opacity-100",
        "group-data-[align=start]/message:-ms-1 group-data-[align=start]/message:-mt-1",
        "group-data-[align=end]/message:-me-1 group-data-[align=end]/message:-mt-1",
        className,
      )}
      {...props}
    />
  );
}

export { Message, MessageActions, MessageContent };

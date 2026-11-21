import type { ReactNode } from "react";

import { StatusBadge } from "@/components/ui/status-badge";

/**
 * A message's own delivery problem, under its bubble: the state as glyph and word, an optional
 * reason, and the actions that resolve it. Always visible, unlike the hover-revealed actions.
 */
export function MessageDeliveryNote({
  label,
  detail,
  children,
}: {
  label: string;
  detail?: ReactNode;
  /** Ghost `xs` buttons, in the order they should be read. */
  children?: ReactNode;
}) {
  return (
    <div className="flex max-w-[85%] flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-xs">
      <StatusBadge tone="danger" role="alert">
        {label}
      </StatusBadge>
      {detail ? <span className="min-w-0 break-words text-muted-foreground">{detail}</span> : null}
      {children ? <span className="flex items-center gap-0.5">{children}</span> : null}
    </div>
  );
}

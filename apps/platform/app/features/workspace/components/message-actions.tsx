import { Copy01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MessageActions } from "@/components/ui/message";

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function copyText(value: string) {
  void navigator.clipboard.writeText(value).then(
    () => toast.success("Copied"),
    () => toast.error("Couldn't copy. Select the text and copy it instead."),
  );
}

/**
 * A message's actions: Copy is always available in the row. The menu is headed by when the
 * message was sent, plus the turn's duration when known.
 */
export function MessageActionMenu({
  createdAt,
  meta,
  copyValue,
  copyLabel,
}: {
  createdAt: string;
  meta?: ReactNode;
  copyValue: string;
  copyLabel: string;
}) {
  return (
    <MessageActions>
      <CopyButton value={copyValue} label={copyLabel} tooltip size="icon-xs" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Message actions">
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="w-max min-w-52">
          <DropdownMenuLabel>
            <span className="flex items-center gap-1.5 font-normal whitespace-nowrap tabular-nums">
              <time dateTime={createdAt}>{dateTimeFormatter.format(new Date(createdAt))}</time>
              {meta}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => copyText(copyValue)}>
              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} />
              {copyLabel}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </MessageActions>
  );
}

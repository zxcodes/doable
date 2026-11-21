import {
  ArrowDown01Icon,
  ArrowUp02Icon,
  Attachment01Icon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";

import { activeConnection } from "../model";

/**
 * One sunken surface: the field above, a bar below (DESIGN.md "Composer"). Nothing sits around it.
 */
export function Composer({
  initialDraft = "",
  placeholder,
  busy,
  onSend,
  onStop,
}: {
  /** A starter idea the owner picked; the composer remounts when it changes. */
  initialDraft?: string;
  placeholder: string;
  /** A turn is running: the send button becomes Stop. */
  busy: boolean;
  /** Absent while sending is unavailable. The draft clears at once; delivery shows on the message. */
  onSend?: (prompt: string) => void;
  /** Absent while stopping a turn is unavailable. */
  onStop?: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);

  function send() {
    const prompt = draft.trim();
    if (!onSend || busy || !prompt) return;
    onSend(prompt);
    setDraft("");
  }

  return (
    <div className="flex-none px-2.5 pt-2 pb-2.5 md:px-5.5 md:pb-4.5">
      <form
        className="mx-auto max-w-column rounded-composer bg-surface-sunken shadow-hairline focus-within:shadow-focus"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <Textarea
          variant="composer"
          aria-label="Prompt"
          placeholder={`${placeholder} Enter sends, Shift+Enter adds a line.`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <div className="flex items-center gap-1 px-1.75 pt-1 pb-1.75">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled
            aria-label="Attach a file or screenshot"
            title="Attachments are not available yet"
          >
            <HugeiconsIcon icon={Attachment01Icon} strokeWidth={1.75} />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="chip">
                {activeConnection.harness}
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>Connection</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={activeConnection.harness}>
                <DropdownMenuRadioItem value={activeConnection.harness}>
                  {activeConnection.harness} · Subscription
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="flex-1" />
          {busy ? (
            <Button
              type="button"
              size="icon"
              aria-label="Stop"
              disabled={!onStop}
              title={onStop ? undefined : "Stopping a turn is not available yet"}
              onClick={onStop}
            >
              <HugeiconsIcon icon={StopIcon} strokeWidth={1.75} />
            </Button>
          ) : (
            <Button type="submit" variant="signal" size="icon" aria-label="Send" disabled={!onSend}>
              <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={1.75} />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

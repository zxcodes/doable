import {
  ArrowUp02Icon,
  Attachment01Icon,
  Cancel01Icon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type QueueProps = {
  queued?: string | null;
  queueError?: string;
  onEdit?: (prompt: string, onSuccess: () => void) => void;
  onRemove?: () => void;
};

function queueEditorKey(
  event: KeyboardEvent<HTMLTextAreaElement>,
  save: () => void,
  cancel: () => void,
) {
  if (event.nativeEvent.isComposing) return;
  if (event.key === "Escape") cancel();
  else if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    save();
  }
}

function QueueTray({ queued, queueError, onEdit, onRemove }: QueueProps) {
  const [edit, setEdit] = useState<{ original: string; text: string }>();
  const stale = edit && edit.original !== queued;
  function save() {
    if (edit?.text.trim() && !stale) onEdit?.(edit.text.trim(), () => setEdit(undefined));
  }
  return queued || edit ? (
    <div className="mx-2 mt-2 rounded-control bg-panel py-1.75 pr-1.5 pl-3 text-ui shadow-hairline">
      <p className="text-2xs text-faint">
        {queued
          ? "Queued. The agent reads it when this turn ends."
          : "This message is no longer queued."}
      </p>
      {edit ? (
        <QueueEditor
          text={edit.text}
          stale={!!stale}
          save={onEdit ? save : undefined}
          onChange={(text) => setEdit({ ...edit, text })}
          cancel={() => setEdit(undefined)}
        />
      ) : queued ? (
        <div className="flex items-center gap-1">
          <span className="min-w-0 flex-1 truncate" title={queued}>
            {queued}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="chip"
            disabled={!onEdit}
            onClick={() => setEdit({ original: queued, text: queued })}
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Remove the queued message"
            disabled={!onRemove}
            onClick={onRemove}
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
          </Button>
        </div>
      ) : null}
      {queueError ? (
        <p role="alert" className="text-xs text-destructive">
          {queueError}
        </p>
      ) : null}
    </div>
  ) : null;
}

function QueueEditor({
  text,
  stale,
  save,
  onChange,
  cancel,
}: {
  text: string;
  stale: boolean;
  save?: () => void;
  onChange: (text: string) => void;
  cancel: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
  }, []);
  return (
    <>
      <Textarea
        aria-label="Edit queued message"
        value={text}
        ref={field}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => queueEditorKey(event, () => save?.(), cancel)}
      />
      {stale ? (
        <p className="text-xs text-muted-foreground">Your unsaved edit is kept here to copy.</p>
      ) : null}
      <div className="flex gap-1">
        <Button type="button" size="chip" disabled={!save || stale || !text.trim()} onClick={save}>
          Save
        </Button>
        <Button type="button" size="chip" variant="ghost" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}

export function Composer({
  initialDraft = "",
  placeholder,
  busy,
  onSend,
  onStop,
  ...queue
}: QueueProps & {
  initialDraft?: string;
  placeholder: string;
  busy: boolean;
  onSend?: (prompt: string, onSuccess: () => void) => void;
  onStop?: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const canSend = !!onSend && !!draft.trim() && !queue.queued;
  function send() {
    if (!canSend) return;
    onSend(draft.trim(), () => setDraft((current) => (current === draft ? "" : current)));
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
        <QueueTray {...queue} />
        <Textarea
          variant="composer"
          aria-label="Message"
          placeholder={`${busy ? "Message the agent. It reads this when the turn ends." : placeholder} Enter sends, Shift+Enter adds a line.`}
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
          <span className="text-xs text-muted-foreground">Claude Code · your subscription</span>
          <span className="flex-1" />
          {busy ? (
            <>
              {canSend ? (
                <Button type="submit" variant="ghost" size="chip">
                  Queue
                </Button>
              ) : null}
              <Button
                type="button"
                size="icon"
                aria-label="Stop the agent"
                disabled={!onStop}
                onClick={onStop}
              >
                <HugeiconsIcon icon={StopIcon} strokeWidth={1.75} />
              </Button>
            </>
          ) : (
            <Button
              type="submit"
              variant="signal"
              size="icon"
              aria-label="Send"
              disabled={!canSend}
            >
              <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={1.75} />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

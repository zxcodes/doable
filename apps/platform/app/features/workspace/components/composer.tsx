import {
  COMPOSER_ATTACHMENTS_MAX,
  type ComposerUploadAttachment,
} from "@doable/protocol/composer-attachment";
import {
  Add01Icon,
  ArrowUp02Icon,
  Attachment01Icon,
  Cancel01Icon,
  Mic01Icon,
  MoreHorizontalIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";

import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentMedia,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import { DictationDock } from "@/components/ui/dictation-dock";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";

import type { ComposerSubmission } from "../chat";
import { useComposerDictation } from "../composer-dictation";
import { uploadComposerFile } from "../composer-uploads";
import { ModelPicker } from "./model-picker";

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
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
  if (event.key === "Escape") cancel();
  else if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    save();
  }
}

function QueueTray({
  queued,
  queueError,
  onEdit,
  onRemove,
  ref,
}: QueueProps & { ref: Ref<{ editNewest: () => void }> }) {
  const [edit, setEdit] = useState<{ original: string; text: string }>();
  const stale = edit && edit.original !== queued;
  function editNewest() {
    if (queued != null && onEdit)
      setEdit((current) => current ?? { original: queued, text: queued });
  }
  useImperativeHandle(ref, () => ({ editNewest }));
  function save() {
    if (edit?.text.trim() && !stale) onEdit?.(edit.text.trim(), () => setEdit(undefined));
  }
  if (queued == null && !edit) return null;
  return (
    <div className="mx-2 mt-2 rounded-control bg-panel py-1.75 pr-1.5 pl-3 text-ui shadow-panel">
      {queued == null ? (
        <p className="text-2xs text-faint">This message is no longer queued.</p>
      ) : null}
      {edit ? (
        <QueueEditor
          text={edit.text}
          stale={!!stale}
          save={onEdit ? save : undefined}
          onChange={(text) => setEdit({ ...edit, text })}
          cancel={() => setEdit(undefined)}
        />
      ) : (
        <div className="flex items-center gap-1">
          <span className="shrink-0 pr-1 text-xs text-muted-foreground">Queued</span>
          <span className="min-w-0 flex-1 truncate" title={queued ?? undefined}>
            {queued || "Attachments"}
          </span>
          <Button type="button" variant="ghost" size="xs" disabled={!onEdit} onClick={editNewest}>
            Edit
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="More queue actions"
                disabled={!onRemove}
              >
                <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
                  Remove
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {queueError ? (
        <p role="alert" className="text-xs text-destructive">
          {queueError}
        </p>
      ) : null}
    </div>
  );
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
        <Button type="button" size="xs" disabled={!save || stale || !text.trim()} onClick={save}>
          Save
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}

function ComposerFiles({
  files,
  remove,
}: {
  files: ComposerUploadAttachment[];
  remove: (id: string) => void;
}) {
  if (!files.length) return null;
  return (
    <div className="flex flex-wrap gap-2 px-3 pt-3" aria-label="Attachments">
      {files.map((file) => (
        <Attachment key={file.id} size="xs">
          <AttachmentMedia>
            <HugeiconsIcon icon={Attachment01Icon} strokeWidth={1.75} />
          </AttachmentMedia>
          <span data-slot="attachment-content" className="max-w-48 truncate" title={file.name}>
            {file.name}
          </span>
          <AttachmentActions>
            <AttachmentAction
              type="button"
              aria-label={`Remove ${file.name}`}
              onClick={() => remove(file.id)}
            >
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
            </AttachmentAction>
          </AttachmentActions>
        </Attachment>
      ))}
    </div>
  );
}

function AttachMenu({
  addFiles,
  pending,
}: {
  addFiles: (files: File[]) => void;
  pending: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          addFiles(files);
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={pending ? "Uploading files" : "Add attachment"}
            disabled={pending}
          >
            {pending ? <Spinner /> : <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => input.current?.click()}>
              <HugeiconsIcon icon={Attachment01Icon} strokeWidth={1.75} /> Attach files
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function SendControl({
  busy,
  canSend,
  onStop,
}: {
  busy: boolean;
  canSend: boolean;
  onStop?: () => void;
}) {
  if (!busy)
    return (
      <Button type="submit" size="icon" aria-label="Send" disabled={!canSend}>
        <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={1.75} />
      </Button>
    );
  return (
    <>
      {canSend ? (
        <Button type="submit" variant="ghost" size="xs">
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
  );
}

function RecordingDock({ dictation }: { dictation: ReturnType<typeof useComposerDictation> }) {
  return (
    <DictationDock
      stream={dictation.stream}
      audioContext={dictation.audioContext}
      phase={dictation.starting ? "starting" : dictation.listening ? "listening" : "transcribing"}
      onCancel={dictation.cancel}
      onStop={() => void dictation.stop()}
    />
  );
}

export function Composer({
  initialDraft = "",
  placeholder,
  busy,
  currentModel,
  currentEffort,
  onDraftChange,
  onSend,
  onStop,
  ...queue
}: QueueProps & {
  initialDraft?: string;
  placeholder: string;
  busy: boolean;
  currentModel?: string;
  currentEffort?: string;
  onDraftChange?: (draft: string) => void;
  onSend?: (input: ComposerSubmission, onSuccess: () => void) => void;
  onStop?: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [dictationError, setDictationError] = useState<string>();
  const dictation = useComposerDictation(setDictationError);
  const textarea = useRef<HTMLTextAreaElement>(null);
  function startDictation() {
    setDictationError(undefined);
    const start = textarea.current?.selectionStart ?? draft.length;
    const end = textarea.current?.selectionEnd ?? start;
    void dictation.start((text) => {
      setDraft((current) =>
        current === draft
          ? current.slice(0, start) + text + current.slice(end)
          : [current, text].filter(Boolean).join(" "),
      );
      textarea.current?.focus({ preventScroll: true });
    });
  }
  const [attachments, setAttachments] = useState<ComposerUploadAttachment[]>([]);
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      if (attachments.length + files.length > COMPOSER_ATTACHMENTS_MAX)
        throw new Error(`A message can carry up to ${COMPOSER_ATTACHMENTS_MAX} files.`);
      for (const file of files) {
        const uploaded = await uploadComposerFile(file);
        setAttachments((current) => [...current, uploaded]);
      }
    },
  });
  function addFiles(files: File[]) {
    if (files.length && !upload.isPending) upload.mutate(files);
  }
  const [selection, setSelection] = useState<{ model: string; effort?: string }>();
  const choice = selection ?? { model: currentModel ?? "default", effort: currentEffort };
  const queueTray = useRef<{ editNewest: () => void }>(null);
  const hardwareKeyboardSeen = useRef(false);
  const canSend =
    !!onSend &&
    (!!draft.trim() || attachments.length > 0) &&
    !upload.isPending &&
    !dictation.busy &&
    !dictation.listening &&
    queue.queued == null;
  function send() {
    if (!canSend) return;
    const sent = new Set(attachments.map((file) => file.id));
    onSend(
      {
        prompt: draft.trim(),
        ...choice,
        attachments: attachments.length ? attachments : undefined,
      },
      () => {
        setDraft((current) => (current === draft ? "" : current));
        setAttachments((current) => current.filter((file) => !sent.has(file.id)));
      },
    );
  }
  function onDraftKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.metaKey || event.ctrlKey || event.altKey || /^(?:Arrow|Escape)/u.test(event.key)) {
      hardwareKeyboardSeen.current = true;
    }
    if (event.altKey && event.key === "ArrowUp" && !draft && queue.queued != null && queue.onEdit) {
      event.preventDefault();
      queueTray.current?.editNewest();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    if (
      !hardwareKeyboardSeen.current &&
      window.matchMedia("(pointer: coarse) and (not (any-pointer: fine))").matches
    )
      return;
    event.preventDefault();
    send();
  }
  return (
    <div className="flex-none px-2.5 pt-2 pb-2.5 md:px-5.5 md:pb-4.5">
      <form
        className="mx-auto max-w-column rounded-2xl bg-surface-sunken shadow-raised"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <QueueTray {...queue} ref={queueTray} />
        <ComposerFiles
          files={attachments}
          remove={(id) => setAttachments((current) => current.filter((file) => file.id !== id))}
        />
        {upload.isError ? (
          <p role="alert" className="px-3 pt-2 text-xs text-destructive">
            {upload.error.message}
          </p>
        ) : null}
        {dictationError ? (
          <p role="alert" className="px-3 pt-2 text-xs text-destructive">
            {dictationError}
          </p>
        ) : null}
        <Textarea
          ref={textarea}
          variant="composer"
          aria-label="Message"
          placeholder={`${placeholder} Enter sends, Shift+Enter adds a line.`}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            onDraftChange?.(event.target.value);
          }}
          onKeyDown={onDraftKey}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (files.length && !event.clipboardData.getData("text/plain")) {
              event.preventDefault();
              addFiles(files);
            }
          }}
        />
        {dictation.busy || dictation.listening ? (
          <RecordingDock dictation={dictation} />
        ) : (
          <div className="flex items-center gap-1 px-1.75 pt-1 pb-1.75">
            <AttachMenu addFiles={addFiles} pending={upload.isPending} />
            <span className="flex-1" />
            <ModelPicker {...choice} onChange={setSelection} />
            {dictation.supported ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Dictate message"
                title="Dictate"
                onClick={startDictation}
              >
                <HugeiconsIcon icon={Mic01Icon} strokeWidth={1.75} />
              </Button>
            ) : null}
            <SendControl busy={busy} canSend={canSend} onStop={onStop} />
          </div>
        )}
      </form>
    </div>
  );
}

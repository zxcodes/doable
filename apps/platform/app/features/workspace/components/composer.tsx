import {
  Add01Icon,
  ArrowUp02Icon,
  Attachment01Icon,
  Cancel01Icon,
  Mic01Icon,
  MoreHorizontalIcon,
  Queue01Icon,
  RefreshIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Dispatch,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  type SetStateAction,
} from "react";

import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentMedia,
  AttachmentTrigger,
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
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemGroup } from "@/components/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import type { ComposerSubmission } from "../chat";
import { useComposerDictation } from "../composer-dictation";
import { useDraftFiles, type DraftFile, type PreviewImage } from "../composer-draft-files";
import { formatComposerBytes } from "../composer-uploads";
import {
  NewAppChoiceContext,
  raceFrom,
  type AgentChoice,
  type ModelChoice,
  type NewAppChoice,
} from "../new-app-choice";
import { AttachmentImageDialog } from "./attachment-image-dialog";
import { ComposerChip } from "./composer-chip";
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

function QueuedMessageEditor({
  text,
  stale,
  itemMissing,
  connected,
  onTextChange,
  onKeepEdit,
  onSave,
  onCancel,
}: {
  text: string;
  stale: boolean;
  itemMissing: boolean;
  connected: boolean;
  onTextChange: (text: string) => void;
  onKeepEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  // Edit opens from the queued message's action, so typing starts in the editor.
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => {
    field.current?.focus();
  }, []);
  const canSave = !stale && !!text.trim() && connected;
  return (
    <Item size="xs">
      <ItemContent>
        <Field>
          <FieldLabel htmlFor={id}>Edit queued message</FieldLabel>
          <Textarea
            ref={field}
            id={id}
            value={text}
            onChange={(event) => onTextChange(event.target.value)}
            onKeyDown={(event) => queueEditorKey(event, () => canSave && onSave(), onCancel)}
          />
        </Field>
        {stale && (
          <p role="alert" className="text-xs text-muted-foreground">
            {itemMissing
              ? "This message is no longer queued. Your unsaved edit is kept here to copy."
              : "This message changed. Your edit has not been saved."}
          </p>
        )}
        {!connected && (
          <p role="status" className="text-xs text-muted-foreground">
            Reconnect to save. Your edit is preserved.
          </p>
        )}
        <div className="flex gap-2">
          {stale && !itemMissing && (
            <Button type="button" size="xs" variant="outline" onClick={onKeepEdit}>
              Keep my edit
            </Button>
          )}
          <Button type="button" size="xs" disabled={!canSave} onClick={onSave}>
            Save
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </ItemContent>
    </Item>
  );
}

function QueuedMessageRow({
  queued,
  onEdit,
  onRemove,
}: {
  queued: string;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  return (
    <Item size="xs">
      <ItemContent>
        <div className="flex min-w-0 items-baseline gap-2.5">
          <span className="shrink-0 text-xs text-muted-foreground">Queued</span>
          <p className="min-w-0 truncate text-ui" title={queued}>
            {queued || "Attachments"}
          </p>
        </div>
      </ItemContent>
      {onEdit || onRemove ? (
        <ItemActions>
          {onEdit ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label="Edit queued message"
              onClick={onEdit}
            >
              Edit
            </Button>
          ) : null}
          {onRemove ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="More queue actions"
                >
                  <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
                  Remove
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </ItemActions>
      ) : null}
    </Item>
  );
}

/** Doable keeps one editable queued prompt behind the active turn (Doable's queue tray). */
function QueueTray({
  queued,
  queueError,
  onEdit,
  onRemove,
  ref,
}: QueueProps & { ref: Ref<{ editNewest: () => void }> }) {
  const [edit, setEdit] = useState<{ original: string; text: string }>();
  const itemMissing = !!edit && queued == null;
  const stale = !!edit && edit.original !== queued;
  function editNewest() {
    if (queued != null && onEdit)
      setEdit((current) => current ?? { original: queued, text: queued });
  }
  useImperativeHandle(ref, () => ({ editNewest }));
  if (queued == null && !edit) return null;
  return (
    <section aria-label="Queued messages" className="flex flex-col gap-1">
      {/* The queue's own state, as a compact line on the tray: it is part of the input. */}
      {queueError ? (
        <p role="alert" className="mx-4 text-xs text-destructive">
          {queueError}
        </p>
      ) : null}
      <ItemGroup variant="tray" className="mx-3 w-auto">
        {edit ? (
          <QueuedMessageEditor
            text={edit.text}
            stale={stale}
            itemMissing={itemMissing}
            connected={!!onEdit}
            onTextChange={(text) => setEdit({ ...edit, text })}
            onKeepEdit={() => {
              if (queued != null) setEdit({ ...edit, original: queued });
            }}
            onSave={() => onEdit?.(edit.text.trim(), () => setEdit(undefined))}
            onCancel={() => setEdit(undefined)}
          />
        ) : queued != null ? (
          <QueuedMessageRow
            queued={queued}
            onEdit={onEdit ? editNewest : undefined}
            onRemove={onRemove}
          />
        ) : null}
      </ItemGroup>
    </section>
  );
}

function ComposerImages({
  files,
  onPreview,
  onRemove,
}: {
  files: DraftFile[];
  onPreview: (image: PreviewImage, opener: HTMLButtonElement) => void;
  onRemove: (key: string) => void;
}) {
  const images = files.filter((file) => file.upload && file.preview);
  if (!images.length) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-2 px-1" aria-label="Images">
      {images.map(({ key, upload, preview }) =>
        upload && preview ? (
          <li key={key}>
            <Attachment variant="thumbnail">
              <AttachmentMedia variant="image">
                <img data-slot="attachment-image" src={preview.dataUrl} alt={upload.name} />
              </AttachmentMedia>
              <AttachmentTrigger
                title={`${upload.name} · ${formatComposerBytes(upload.byteLength)}`}
                aria-label={`Preview ${upload.name}`}
                onClick={(event) => onPreview(preview, event.currentTarget)}
              />
              <AttachmentActions>
                <AttachmentAction
                  type="button"
                  variant="secondary"
                  size="icon-overlay"
                  aria-label={`Remove ${upload.name}`}
                  onClick={() => onRemove(key)}
                >
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
                </AttachmentAction>
              </AttachmentActions>
            </Attachment>
          </li>
        ) : null,
      )}
    </ul>
  );
}

function ComposerUpload({
  file,
  onRemove,
  onRetry,
}: {
  file: DraftFile;
  onRemove: () => void;
  onRetry: () => void;
}) {
  if (file.upload)
    return (
      <ComposerChip
        kind="upload"
        label={file.upload.name}
        meta={formatComposerBytes(file.upload.byteLength)}
        onRemove={onRemove}
      />
    );
  return (
    <ComposerChip
      kind="upload"
      pending={!file.error}
      failed={!!file.error}
      label={file.file.name}
      title={file.error ?? `Uploading ${file.file.name}`}
      onRemove={onRemove}
    >
      {!file.error ? (
        <span className="sr-only" role="status">
          Uploading
        </span>
      ) : null}
      {file.error ? (
        <button
          type="button"
          className="composer-chip-action"
          aria-label={`Retry uploading ${file.file.name}`}
          title="Retry"
          onClick={onRetry}
        >
          <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.75} />
        </button>
      ) : null}
    </ComposerChip>
  );
}

function ComposerContext({
  files,
  onRemove,
  onRetry,
}: {
  files: DraftFile[];
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  // Uploaded images show as thumbnails; everything else (and every pending upload) is a chip.
  const chips = files.filter((file) => !(file.upload && file.preview));
  if (!chips.length) return null;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5 px-1 text-sm" aria-label="Context">
      {chips.map((file) => (
        <ComposerUpload
          key={file.key}
          file={file}
          onRemove={() => onRemove(file.key)}
          onRetry={() => onRetry(file.key)}
        />
      ))}
    </div>
  );
}

function AttachMenu({
  addFiles,
  disabled,
}: {
  addFiles: (files: File[]) => void;
  disabled: boolean;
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
            size="icon-compact"
            aria-label="Add attachment"
            disabled={disabled}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />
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

/** Doable's composerPresentation, trimmed to Doable's Send, Queue and Interrupt. */
function composerPresentation({
  busy,
  draft,
  files,
  queued,
  canSend,
  canStop,
  stopping,
  submitting,
}: {
  busy: boolean;
  draft: string;
  files: DraftFile[];
  queued: string | null | undefined;
  canSend: boolean;
  canStop: boolean;
  stopping: boolean;
  submitting: boolean;
}) {
  const empty = !draft.trim() && files.length === 0;
  const interrupt = busy && empty && (canStop || stopping);
  const sendAction = interrupt ? "Interrupt" : busy ? "Queue message" : "Send message";
  const failed = files.some((file) => file.error);
  const uploading = files.some((file) => !file.upload && !file.error);
  const queueFull = busy && queued != null;
  const sendBlocker =
    submitting || interrupt
      ? null
      : failed
        ? "Retry or remove the failed upload before sending."
        : uploading
          ? "Files are still uploading."
          : queueFull
            ? "A message is already queued. Edit or remove it before queueing another."
            : !canSend
              ? "Sending is unavailable. Check the thread’s connection."
              : null;
  const sendUnavailable = interrupt
    ? stopping || !canStop
    : submitting || empty || failed || uploading || queueFull || !canSend;
  const sendIcon = interrupt ? StopIcon : busy ? Queue01Icon : ArrowUp02Icon;
  const sendHelp = submitting
    ? "Sending"
    : (sendBlocker ??
      (!interrupt && empty ? "Write a message or attach a file to send." : sendAction));
  return { interrupt, sendAction, sendBlocker, sendHelp, sendIcon, sendUnavailable };
}

/** A blocked send stays pressable so touch can ask why. */
function ComposerBlockedSend({
  label,
  describedBy,
  icon,
  reason,
}: {
  label: string;
  describedBy: string;
  icon: typeof ArrowUp02Icon;
  reason: string;
}) {
  const [open, setOpen] = useState(false);
  const [tooltip, setTooltip] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip open={!open && tooltip} onOpenChange={setTooltip}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              size="icon-compact"
              variant="default"
              aria-label={label}
              aria-disabled="true"
              aria-describedby={describedBy}
            >
              <HugeiconsIcon icon={icon} strokeWidth={1.75} />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
      <PopoverContent
        size="sm"
        side="top"
        align="end"
        aria-label="Why sending is unavailable"
        className="gap-2"
      >
        <p>{reason}</p>
      </PopoverContent>
    </Popover>
  );
}

function ComposerSendButton({
  label,
  help,
  unavailable,
  busy,
  icon,
  onClick,
}: {
  label: string;
  help: string;
  unavailable: boolean;
  busy: boolean;
  icon: typeof ArrowUp02Icon;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="inline-flex"
          tabIndex={unavailable ? 0 : undefined}
          role={unavailable ? "group" : undefined}
          aria-label={unavailable ? help : undefined}
        >
          <Button
            type="button"
            size="icon-compact"
            variant="default"
            aria-label={label}
            aria-busy={busy}
            onClick={onClick}
            disabled={unavailable}
          >
            {busy ? <Spinner aria-hidden /> : <HugeiconsIcon icon={icon} strokeWidth={1.75} />}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{help}</TooltipContent>
    </Tooltip>
  );
}

function StopControl({ stopping, onStop }: { stopping: boolean; onStop?: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-compact"
          variant="ghost"
          aria-label="Stop the agent"
          aria-busy={stopping}
          disabled={stopping || !onStop}
          onClick={onStop}
        >
          {stopping ? (
            <Spinner aria-hidden />
          ) : (
            <HugeiconsIcon icon={StopIcon} strokeWidth={1.75} />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{stopping ? "Stopping" : "Stop the agent"}</TooltipContent>
    </Tooltip>
  );
}

function DictationControl({ disabled, onStart }: { disabled: boolean; onStart: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-compact"
          aria-label="Dictate message"
          disabled={disabled}
          onClick={onStart}
        >
          <HugeiconsIcon icon={Mic01Icon} strokeWidth={1.75} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Dictate</TooltipContent>
    </Tooltip>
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

type Presentation = ReturnType<typeof composerPresentation>;

function SendControl({
  presentation,
  describedBy,
  busy,
  onActivate,
}: {
  presentation: Presentation;
  describedBy: string;
  busy: boolean;
  onActivate: () => void;
}) {
  if (presentation.sendBlocker)
    return (
      <ComposerBlockedSend
        label={presentation.sendAction}
        describedBy={describedBy}
        icon={presentation.sendIcon}
        reason={presentation.sendBlocker}
      />
    );
  return (
    <ComposerSendButton
      label={presentation.sendAction}
      help={presentation.sendHelp}
      unavailable={presentation.sendUnavailable}
      busy={busy}
      icon={presentation.sendIcon}
      onClick={onActivate}
    />
  );
}

/** Files dragged over the composer show Doable's drop overlay and attach on drop. */
function useDropZone(addFiles: (files: File[]) => void) {
  const [dropActive, setDropActive] = useState(false);
  const dropProps = {
    "data-dragging": dropActive || undefined,
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (event.dataTransfer.types.includes("Files")) {
        event.preventDefault();
        setDropActive(true);
      }
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !event.currentTarget.contains(event.relatedTarget)
      )
        setDropActive(false);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      if (event.dataTransfer.files.length === 0) return;
      event.preventDefault();
      setDropActive(false);
      addFiles([...event.dataTransfer.files]);
    },
  };
  return { dropActive, dropProps };
}

/** Enter sends (not on touch-only keyboards); Alt+Up from an empty draft edits the queue. */
function useDraftKeys(send: () => void, editQueued: (() => void) | undefined) {
  const hardwareKeyboardSeen = useRef(false);
  return (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.metaKey || event.ctrlKey || event.altKey || /^(?:Arrow|Escape)/u.test(event.key)) {
      hardwareKeyboardSeen.current = true;
    }
    if (event.altKey && event.key === "ArrowUp" && editQueued) {
      event.preventDefault();
      editQueued();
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
  };
}

function ComposerDraftField({
  textarea,
  placeholder,
  draft,
  onDraft,
  onKeyDown,
  addFiles,
}: {
  textarea: Ref<HTMLTextAreaElement>;
  placeholder: string;
  draft: string;
  onDraft: (draft: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  addFiles: (files: File[]) => void;
}) {
  return (
    <InputGroupTextarea
      ref={textarea}
      aria-label="Message"
      placeholder={`${placeholder} Enter sends, Shift+Enter adds a line.`}
      value={draft}
      onChange={(event) => onDraft(event.target.value)}
      onKeyDown={onKeyDown}
      onPaste={(event) => {
        const pasted = [...event.clipboardData.files];
        if (pasted.length && !event.clipboardData.getData("text/plain")) {
          event.preventDefault();
          addFiles(pasted);
        }
      }}
    />
  );
}

/** Dictation inserts at the caret, or appends when the draft changed while it listened. */
function useDictationInsert(
  textarea: RefObject<HTMLTextAreaElement | null>,
  draft: string,
  setDraft: Dispatch<SetStateAction<string>>,
  setNote: (note: string | undefined) => void,
) {
  const dictation = useComposerDictation(setNote);
  function start() {
    setNote(undefined);
    const from = textarea.current?.selectionStart ?? draft.length;
    const to = textarea.current?.selectionEnd ?? from;
    void dictation.start((text) => {
      setDraft((current) =>
        current === draft
          ? current.slice(0, from) + text + current.slice(to)
          : [current, text].filter(Boolean).join(" "),
      );
      textarea.current?.focus({ preventScroll: true });
    });
  }
  return { dictation, dictating: dictation.busy || dictation.listening, start };
}

function ComposerFeedback({
  note,
  blocker,
  blockerId,
}: {
  note?: string;
  blocker: string | null;
  blockerId: string;
}) {
  return (
    <>
      {note ? (
        <p role="status" className="mt-1 px-1 text-xs text-destructive">
          {note}
        </p>
      ) : null}
      {blocker ? (
        <span id={blockerId} className="sr-only">
          {blocker}
        </span>
      ) : null}
    </>
  );
}

function ComposerFooter({
  hidden,
  submitting,
  stopping,
  busy,
  presentation,
  sendHelpId,
  dictation,
  addFiles,
  picker,
  onStop,
  onStartDictation,
  onSend,
}: {
  hidden: boolean;
  submitting: boolean;
  stopping: boolean;
  busy: boolean;
  presentation: Presentation;
  sendHelpId: string;
  dictation: ReturnType<typeof useComposerDictation>;
  addFiles: (files: File[]) => void;
  picker: ReactNode;
  onStop?: () => void;
  onStartDictation: () => void;
  onSend: () => void;
}) {
  return (
    <InputGroupAddon align="block-end" className={hidden ? "hidden" : undefined}>
      <div className="flex min-w-0 shrink-0 items-center gap-1">
        <AttachMenu addFiles={addFiles} disabled={submitting} />
      </div>
      <div className="ml-auto flex min-w-0 flex-auto items-center justify-end gap-1">
        {picker}
        {busy && !presentation.interrupt && (onStop || stopping) ? (
          <StopControl stopping={stopping} onStop={onStop} />
        ) : null}
        {dictation.supported ? (
          <DictationControl disabled={submitting || dictation.busy} onStart={onStartDictation} />
        ) : null}
        <SendControl
          presentation={presentation}
          describedBy={sendHelpId}
          busy={submitting || (presentation.interrupt && stopping)}
          onActivate={presentation.interrupt ? () => onStop?.() : onSend}
        />
      </div>
    </InputGroupAddon>
  );
}

/**
 * The agent and model a send uses. Codex has no "default" alias: without a model the send omits
 * it and the server runs the Codex catalog's default. A race applies each side's model when it delivers, so its
 * submission names none.
 */
function composerChoice(
  agent: AgentChoice["agent"] | undefined,
  selection: NewAppChoice | undefined,
  currentModel: string | undefined,
  currentEffort: string | undefined,
) {
  if (selection?.agent === "both") {
    const choice: ModelChoice = {};
    return { selectedAgent: agent ?? "claude", choice };
  }
  const selectedAgent = agent ?? selection?.agent ?? "claude";
  const choice = selection
    ? { model: selection.model, effort: selection.effort }
    : {
        model: currentModel ?? (selectedAgent === "codex" ? undefined : "default"),
        effort: currentEffort,
      };
  return { selectedAgent, choice };
}

/**
 * A new app chooses its agent with the model (the page keeps that choice for the launch), or
 * both agents side by side; an existing app's agent is fixed at creation.
 */
function useComposerChoice(
  agent: AgentChoice["agent"] | undefined,
  currentModel: string | undefined,
  currentEffort: string | undefined,
) {
  const newApp = useContext(NewAppChoiceContext);
  const [localSelection, setLocalSelection] = useState<AgentChoice>();
  const setSelection = agent ? setLocalSelection : (newApp?.setChoice ?? setLocalSelection);
  const { selectedAgent, choice } = composerChoice(
    agent,
    agent ? localSelection : newApp?.choice,
    currentModel,
    currentEffort,
  );
  const offered: readonly AgentChoice["agent"][] = agent
    ? [agent]
    : newApp
      ? ["claude", "codex"]
      : ["claude"];
  const race =
    !agent && newApp
      ? {
          choice: newApp.choice?.agent === "both" ? newApp.choice : undefined,
          onSelect: () => newApp.setChoice(raceFrom(newApp.choice, newApp.sides)),
          onChange: newApp.setChoice,
        }
      : undefined;
  return { selectedAgent, choice, setSelection, offered, race };
}

export function Composer({
  agent,
  initialDraft = "",
  placeholder,
  busy,
  submitting = false,
  stopping = false,
  currentModel,
  currentEffort,
  onDraftChange,
  onSend,
  onStop,
  toolbarHint,
  ...queue
}: QueueProps & {
  agent?: "claude" | "codex";
  /**
   * Shown in place of the model picker where the composer has no one model to choose (a race:
   * each side keeps its own model).
   */
  toolbarHint?: ReactNode;
  initialDraft?: string;
  placeholder: string;
  busy: boolean;
  /** The send is in flight (the parent's mutation owns it). */
  submitting?: boolean;
  /** A stop request is in flight (the parent's mutation owns it). */
  stopping?: boolean;
  currentModel?: string;
  currentEffort?: string;
  onDraftChange?: (draft: string) => void;
  onSend?: (input: ComposerSubmission, onSuccess: () => void) => void;
  onStop?: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [composerNote, setComposerNote] = useState<string>();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const sendHelpId = useId();
  const {
    dictation,
    dictating,
    start: startDictation,
  } = useDictationInsert(textarea, draft, setDraft, setComposerNote);
  const { files, add: addFiles, release, retry } = useDraftFiles(setComposerNote);
  const { dropActive, dropProps } = useDropZone(addFiles);
  const [previewImage, setPreviewImage] = useState<PreviewImage | null>(null);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const { selectedAgent, choice, setSelection, offered, race } = useComposerChoice(
    agent,
    currentModel,
    currentEffort,
  );
  const queueTray = useRef<{ editNewest: () => void }>(null);
  const presentation = composerPresentation({
    busy,
    draft,
    files,
    queued: queue.queued,
    canSend: !!onSend,
    canStop: !!onStop,
    stopping,
    submitting,
  });
  function send() {
    if (presentation.interrupt || presentation.sendUnavailable || dictating || !onSend) return;
    const sent = new Set(files.map((file) => file.key));
    const attachments = files.flatMap((file) => (file.upload ? [file.upload] : []));
    onSend(
      {
        prompt: draft.trim(),
        ...choice,
        attachments: attachments.length ? attachments : undefined,
      },
      () => {
        setDraft((current) => (current === draft ? "" : current));
        release(sent);
      },
    );
  }
  const onDraftKey = useDraftKeys(
    send,
    !draft && queue.queued != null && queue.onEdit
      ? () => queueTray.current?.editNewest()
      : undefined,
  );
  const removeFile = (key: string) => release(new Set([key]));
  return (
    <div className="flex-none px-2.5 pt-2 pb-2.5 md:px-5.5 md:pb-4.5">
      <div className="mx-auto flex max-w-column flex-col">
        <QueueTray {...queue} ref={queueTray} />
        <InputGroup variant="composer" aria-label="Message composer" {...dropProps}>
          {dropActive && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-2 rounded-xl border-2 border-dashed border-primary/50 bg-primary/5"
            />
          )}
          <ComposerImages
            files={files}
            onPreview={(image, opener) => {
              previewOpener.current = opener;
              setPreviewImage(image);
            }}
            onRemove={removeFile}
          />
          <ComposerContext files={files} onRemove={removeFile} onRetry={retry} />
          <ComposerDraftField
            textarea={textarea}
            placeholder={placeholder}
            draft={draft}
            onDraft={(next) => {
              setDraft(next);
              onDraftChange?.(next);
            }}
            onKeyDown={onDraftKey}
            addFiles={addFiles}
          />
          <ComposerFeedback
            note={composerNote}
            blocker={presentation.sendBlocker}
            blockerId={sendHelpId}
          />
          {dictating ? <RecordingDock dictation={dictation} /> : null}
          <ComposerFooter
            hidden={dictating}
            submitting={submitting}
            stopping={stopping}
            busy={busy}
            presentation={presentation}
            sendHelpId={sendHelpId}
            dictation={dictation}
            addFiles={addFiles}
            picker={
              toolbarHint ?? (
                <ModelPicker
                  agent={selectedAgent}
                  agents={offered}
                  {...choice}
                  race={race}
                  onChange={setSelection}
                />
              )
            }
            onStop={onStop}
            onStartDictation={startDictation}
            onSend={send}
          />
        </InputGroup>
        <AttachmentImageDialog
          images={files.flatMap((file) => (file.upload && file.preview ? [file.preview] : []))}
          image={previewImage}
          opener={previewOpener}
          onImageChange={setPreviewImage}
          onClose={() => setPreviewImage(null)}
        />
      </div>
    </div>
  );
}

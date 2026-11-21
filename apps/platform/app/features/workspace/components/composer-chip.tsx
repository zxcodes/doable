import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";

import { StatusBadge } from "@/components/ui/status-badge";

interface ComposerChipProps {
  kind: string;
  icon?: ReactNode;
  label: string;
  /** Secondary text such as a size; muted and never truncated. */
  meta?: string;
  title?: string;
  /** Still uploading; the shared status glyph owns active-work feedback. */
  pending?: boolean;
  failed?: boolean;
  unavailable?: boolean;
  /** Renders the chip as a link (sent attachments); external links open a new tab. */
  href?: string;
  download?: string;
  onOpen?: () => void;
  openLabel?: string;
  onRemove?: () => void;
  removeLabel?: string;
  /** Extra trailing actions (for example Retry), placed before remove. */
  children?: ReactNode;
}

/**
 * The composer's context chip outside the editor (attachments, skills, uploads), also used
 * for attachments on sent messages. It shares the `.composer-chip` treatment with editor
 * mentions so every chip has one size and shape. Only files carry a glyph (their type
 * icon); every other kind is a tinted label.
 */
export function ComposerChip({
  kind,
  icon,
  label,
  meta,
  title,
  pending,
  failed,
  unavailable,
  href,
  download,
  onOpen,
  openLabel,
  onRemove,
  removeLabel,
  children,
}: ComposerChipProps) {
  const state = {
    "data-kind": kind,
    "data-pending": pending || undefined,
    "data-failed": failed || undefined,
    "data-unavailable": unavailable || undefined,
    title: title ?? label,
  };
  if (href)
    return (
      <a
        className="composer-chip outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        href={href}
        download={download}
        {...(download ? {} : { target: "_blank", rel: "noreferrer" })}
        {...state}
      >
        <ComposerChipContent
          icon={icon}
          label={label}
          meta={meta}
          pending={pending}
          failed={failed}
          unavailable={unavailable}
          onOpen={onOpen}
          openLabel={openLabel}
          onRemove={onRemove}
          removeLabel={removeLabel}
        >
          {children}
        </ComposerChipContent>
      </a>
    );
  return (
    <span className="composer-chip" {...state}>
      <ComposerChipContent
        icon={icon}
        label={label}
        meta={meta}
        pending={pending}
        failed={failed}
        unavailable={unavailable}
        onOpen={onOpen}
        openLabel={openLabel}
        onRemove={onRemove}
        removeLabel={removeLabel}
      >
        {children}
      </ComposerChipContent>
    </span>
  );
}

function ComposerChipContent({
  icon,
  label,
  meta,
  pending,
  failed,
  unavailable,
  onOpen,
  openLabel,
  onRemove,
  removeLabel,
  children,
}: Pick<
  ComposerChipProps,
  | "icon"
  | "label"
  | "meta"
  | "pending"
  | "failed"
  | "unavailable"
  | "onOpen"
  | "openLabel"
  | "onRemove"
  | "removeLabel"
  | "children"
>) {
  return (
    <>
      {icon}
      <ComposerChipLabel label={label} onOpen={onOpen} openLabel={openLabel} />
      {meta ? <span className="composer-chip-meta">{meta}</span> : null}
      <ComposerChipStatus pending={pending} failed={failed} unavailable={unavailable} />
      {children}
      <ComposerChipRemove label={label} onRemove={onRemove} removeLabel={removeLabel} />
    </>
  );
}

function ComposerChipLabel({
  label,
  onOpen,
  openLabel,
}: Pick<ComposerChipProps, "label" | "onOpen" | "openLabel">) {
  if (!onOpen) return <span className="composer-chip-label">{label}</span>;
  return (
    <button
      type="button"
      className="composer-chip-label cursor-pointer rounded-sm text-left outline-none transition-colors duration-150 ease-out hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      aria-label={openLabel ?? label}
      onClick={onOpen}
    >
      {label}
    </button>
  );
}

function ComposerChipStatus({
  pending,
  failed,
  unavailable,
}: Pick<ComposerChipProps, "pending" | "failed" | "unavailable">) {
  if (!pending && !failed && !unavailable) return null;
  if (failed) return <StatusBadge tone="danger">Failed</StatusBadge>;
  if (unavailable) return <StatusBadge tone="warning">Unavailable</StatusBadge>;
  return <StatusBadge tone="running">Uploading</StatusBadge>;
}

function ComposerChipRemove({
  label,
  onRemove,
  removeLabel,
}: Pick<ComposerChipProps, "label" | "onRemove" | "removeLabel">) {
  if (!onRemove) return null;
  return (
    <button
      type="button"
      className="composer-chip-action"
      aria-label={removeLabel ?? `Remove ${label}`}
      onClick={onRemove}
    >
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
    </button>
  );
}

import {
  isComposerImageMediaType,
  type ComposerAttachment,
  type ComposerUploadAttachment,
} from "@doable/protocol/composer-attachment";
import { useEffect, useMemo, useRef, useState } from "react";

import { composerUploadUrl } from "../composer-uploads";
import { AttachmentImageDialog, ImagePreview } from "./attachment-image-dialog";
import { ComposerChip } from "./composer-chip";

type GalleryImage = { key: string; name: string; dataUrl: string };

/** Uploads are kept 24 hours; decide already-expired uploads on mount so they never paint first. */
function useExpired(expiresAt: string) {
  const [expiredAt, setExpiredAt] = useState<string | null>(() =>
    Date.parse(expiresAt) <= Date.now() ? expiresAt : null,
  );
  useEffect(() => {
    const timer = setTimeout(
      () => setExpiredAt(expiresAt),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return expiredAt === expiresAt;
}

function ExpiredUploadChip({ attachment }: { attachment: ComposerUploadAttachment }) {
  return (
    <ComposerChip
      kind="upload"
      label={attachment.name}
      meta="Expired"
      unavailable
      title={`${attachment.name} is no longer available. Uploads are kept for 24 hours.`}
    />
  );
}

/** After 24 hours the chip stays, outlined as unavailable. */
function UploadedAttachmentChip({ attachment }: { attachment: ComposerUploadAttachment }) {
  const expired = useExpired(attachment.expiresAt);
  if (expired) return <ExpiredUploadChip attachment={attachment} />;
  const size = `${Math.max(1, Math.round(attachment.byteLength / 1024)).toLocaleString()} KiB`;
  return (
    <ComposerChip
      kind="upload"
      label={attachment.name}
      meta={size}
      href={composerUploadUrl(attachment)}
      download={attachment.name}
    />
  );
}

function UploadedImage({
  attachment,
  onPreview,
}: {
  attachment: ComposerUploadAttachment;
  onPreview: (opener: HTMLButtonElement) => void;
}) {
  const expired = useExpired(attachment.expiresAt);
  if (expired) return <ExpiredUploadChip attachment={attachment} />;
  return (
    <ImagePreview src={composerUploadUrl(attachment)} alt={attachment.name} onPreview={onPreview} />
  );
}

function galleryKey(attachment: ComposerAttachment, index: number) {
  return attachment.kind === "upload" ? `upload:${attachment.id}` : `${attachment.kind}:${index}`;
}

function previewable(attachment: ComposerAttachment) {
  return (
    attachment.kind === "image" ||
    (attachment.kind === "upload" &&
      attachment.image &&
      isComposerImageMediaType(attachment.mediaType))
  );
}

/**
 * A sent message's attachments above its bubble: images as bounded previews opening the
 * message's gallery, other files as download chips with their size.
 */
export function OwnerAttachments({ attachments }: { attachments: ComposerAttachment[] }) {
  const images = useMemo(
    () =>
      attachments.flatMap((attachment, index): GalleryImage[] =>
        attachment.kind === "image"
          ? [
              {
                key: galleryKey(attachment, index),
                name: attachment.name,
                dataUrl: attachment.dataUrl,
              },
            ]
          : attachment.kind === "upload" && previewable(attachment)
            ? [
                {
                  key: galleryKey(attachment, index),
                  name: attachment.name,
                  dataUrl: composerUploadUrl(attachment),
                },
              ]
            : [],
      ),
    [attachments],
  );
  // Keyed, so the open image survives a re-render that rebuilds the attachment list.
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const previewImage = images.find((image) => image.key === previewKey) ?? null;
  const opener = useRef<HTMLButtonElement | null>(null);
  const preview = (key: string) => (button: HTMLButtonElement) => {
    opener.current = button;
    setPreviewKey(key);
  };
  if (!attachments.length) return null;
  return (
    <>
      <ul className="flex max-w-[85%] flex-wrap items-start justify-end gap-1.5 text-sm">
        {attachments.map((attachment, index) => {
          const key = galleryKey(attachment, index);
          return (
            <li key={key} className="min-w-0 max-w-full">
              {attachment.kind === "link" ? (
                <ComposerChip
                  kind="link"
                  label={attachment.label ?? attachment.url}
                  title={attachment.url}
                  href={attachment.url}
                />
              ) : attachment.kind === "image" ? (
                <ImagePreview
                  src={attachment.dataUrl}
                  alt={attachment.name}
                  onPreview={preview(key)}
                />
              ) : attachment.kind === "upload" ? (
                previewable(attachment) ? (
                  <UploadedImage attachment={attachment} onPreview={preview(key)} />
                ) : (
                  <UploadedAttachmentChip attachment={attachment} />
                )
              ) : (
                <ComposerChip kind={attachment.kind} label={attachment.name} />
              )}
            </li>
          );
        })}
      </ul>
      <AttachmentImageDialog
        images={images}
        image={previewImage}
        opener={opener}
        onImageChange={(image) => setPreviewKey(image.key)}
        onClose={() => setPreviewKey(null)}
      />
    </>
  );
}

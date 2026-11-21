import { ArrowLeft01Icon, ArrowRight01Icon, Image01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState, type RefObject } from "react";

import { Attachment, AttachmentMedia, AttachmentTrigger } from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { StatusBadge } from "@/components/ui/status-badge";

type PreviewImage = { name: string; dataUrl: string };

/** One bounded, uncropped surface for sent, native and Markdown images. */
export function ImagePreview({
  src,
  alt,
  width,
  height,
  onPreview,
  interactive = true,
}: {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  onPreview?: (opener: HTMLButtonElement) => void;
  /** Linked Markdown thumbnails use their enclosing full-image trigger instead. */
  interactive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const image = { name: alt, dataUrl: src };
  if (failedSource === src)
    return (
      <StatusBadge tone="warning" role="status">
        {alt}: Image unavailable
      </StatusBadge>
    );
  return (
    <>
      <Attachment variant="preview">
        <AttachmentMedia variant="image">
          <img
            data-slot="attachment-image"
            src={src}
            alt={alt}
            width={width}
            height={height}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailedSource(src)}
          />
        </AttachmentMedia>
        {interactive ? (
          <AttachmentTrigger
            aria-label={`Preview ${alt}`}
            onClick={(event) => {
              opener.current = event.currentTarget;
              if (onPreview) onPreview(event.currentTarget);
              else setOpen(true);
            }}
          />
        ) : null}
      </Attachment>
      {interactive && !onPreview && (
        <AttachmentImageDialog
          images={[image]}
          image={open ? image : null}
          opener={opener}
          onImageChange={() => {}}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** The same message-scoped gallery for draft thumbnails and sent attachments. */
export function AttachmentImageDialog<T extends PreviewImage>({
  images,
  image,
  opener,
  onImageChange,
  onClose,
}: {
  images: readonly T[];
  image: T | null;
  opener: RefObject<HTMLButtonElement | null>;
  onImageChange: (image: T) => void;
  onClose: () => void;
}) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const index = image ? images.indexOf(image) : -1;
  const navigate = (offset: number) => {
    const next = images[(index + offset + images.length) % images.length];
    if (next) onImageChange(next);
  };
  return (
    <Dialog
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] sm:max-w-3xl"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            navigate(event.key === "ArrowLeft" ? -1 : 1);
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus();
        }}
      >
        <DialogTitle title={image?.name}>
          <span className="block truncate pr-8">{image?.name ?? "Image"}</span>
        </DialogTitle>
        <DialogDescription>Use ← → to switch images and Esc to close.</DialogDescription>
        {image && (
          <div className="flex h-[min(65dvh,40rem)] min-h-0 items-center justify-center overflow-hidden rounded-xl bg-surface-sunken">
            {failedSource === image.dataUrl ? (
              <Empty size="sm" role="status">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={Image01Icon} strokeWidth={1.75} />
                  </EmptyMedia>
                  <EmptyTitle>Image unavailable</EmptyTitle>
                  <EmptyDescription>
                    This image could not be displayed. Open the original.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <img
                key={image.dataUrl}
                src={image.dataUrl}
                alt={image.name}
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full object-contain"
                onError={() => setFailedSource(image.dataUrl)}
              />
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {image ? (
            <Button variant="outline" size="sm" asChild>
              <a href={image.dataUrl} target="_blank" rel="noreferrer noopener">
                Open original
              </a>
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Previous image"
              disabled={images.length < 2}
              onClick={() => navigate(-1)}
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
            </Button>
            <span
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="min-w-10 text-center text-xs text-muted-foreground tabular-nums"
            >
              {index + 1} / {images.length}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Next image"
              disabled={images.length < 2}
              onClick={() => navigate(1)}
            >
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

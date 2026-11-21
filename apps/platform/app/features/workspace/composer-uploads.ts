import {
  ComposerUploadAttachmentSchema,
  type ComposerUploadAttachment,
} from "@doable/protocol/composer-attachment";
import { z } from "zod";

const uploadError = z.object({ error: z.string() });

export async function uploadComposerFile(
  file: File,
  options: { signal?: AbortSignal } = {},
): Promise<ComposerUploadAttachment> {
  const response = await fetch("/api/composer/uploads", {
    method: "POST",
    credentials: "same-origin",
    signal: options.signal,
    headers: {
      "content-type": file.type || "application/octet-stream",
      "x-doable-file-name": encodeURIComponent(file.name),
      "x-doable-file-size": String(file.size),
    },
    body: file,
  });
  if (!response.ok) {
    const payload = uploadError.safeParse(await response.json().catch(() => null));
    throw new Error(payload.data?.error ?? "File upload failed. Retry or remove the file.");
  }
  return ComposerUploadAttachmentSchema.parse(await response.json());
}

/** Authenticated URL, not a public object URL; only raster images are served inline. */
export function composerUploadUrl(upload: ComposerUploadAttachment): string {
  return `/api/composer/uploads/${encodeURIComponent(ComposerUploadAttachmentSchema.parse(upload).id)}`;
}

/** Compact byte label for attachment chips (Doable's composer scale). */
export function formatComposerBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

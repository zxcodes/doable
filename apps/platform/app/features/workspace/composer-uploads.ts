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

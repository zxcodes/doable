import { z } from "zod";

export const COMPOSER_ATTACHMENT_TEXT_MAX = 32_000;
/** Images larger than the inline budget use owner-scoped uploads. */
export const COMPOSER_IMAGE_BYTES_MAX = 10 * 1024 * 1024;
/** One message shares this inline byte budget across image bytes, text, and links. */
export const COMPOSER_ATTACHMENT_BYTES_MAX = 256 * 1024;
export const COMPOSER_IMAGE_DATA_URL_MAX = Math.ceil(COMPOSER_ATTACHMENT_BYTES_MAX / 3) * 4 + 64;
/** Uploaded files are references to owner-scoped storage, kept for 24 hours. */
export const COMPOSER_UPLOAD_BYTES_MAX = 50 * 1024 * 1024;
export const COMPOSER_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
export const COMPOSER_ATTACHMENTS_MAX = 100;

const AttachmentNameSchema = z.string().trim().min(1).max(200);

export const ComposerLinkAttachmentSchema = z
  .object({
    kind: z.literal("link"),
    url: z.url({ protocol: /^https?$/ }).max(2_000),
    label: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const ComposerCodeAttachmentSchema = z
  .object({
    kind: z.literal("code"),
    name: AttachmentNameSchema,
    language: z.string().trim().min(1).max(40).optional(),
    text: z.string().min(1).max(COMPOSER_ATTACHMENT_TEXT_MAX),
  })
  .strict();

export const ComposerFileAttachmentSchema = z
  .object({
    kind: z.literal("file"),
    name: AttachmentNameSchema,
    mediaType: z.string().trim().min(1).max(100),
    text: z.string().max(COMPOSER_ATTACHMENT_TEXT_MAX),
    byteLength: z.number().int().nonnegative().max(COMPOSER_ATTACHMENT_TEXT_MAX),
  })
  .strict();

function imageAttachmentSchema(dataUrlMax: number) {
  return z
    .object({
      kind: z.literal("image"),
      name: AttachmentNameSchema,
      mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
      byteLength: z.number().int().positive().max(COMPOSER_IMAGE_BYTES_MAX),
      dataUrl: z.string().min(1).max(dataUrlMax),
    })
    .strict()
    .refine((image) => image.dataUrl.startsWith(`data:${image.mediaType};base64,`), {
      message: "image data must be a base64 data URL for its media type",
    });
}
export const ComposerImageAttachmentSchema = imageAttachmentSchema(COMPOSER_IMAGE_DATA_URL_MAX);

/** References, never file bytes, may enter drafts, queued input and transcripts. */
export const ComposerUploadAttachmentSchema = z
  .object({
    kind: z.literal("upload"),
    id: z.uuid(),
    name: AttachmentNameSchema,
    mediaType: z.string().trim().min(1).max(100),
    byteLength: z.number().int().nonnegative().max(COMPOSER_UPLOAD_BYTES_MAX),
    image: z.boolean(),
    expiresAt: z.iso.datetime(),
  })
  .strict()
  .refine((upload) => upload.image === upload.mediaType.toLowerCase().startsWith("image/"), {
    message: "Image classification must match the media type.",
  })
  .refine((upload) => !upload.image || upload.byteLength <= COMPOSER_IMAGE_BYTES_MAX, {
    message: "Images can be up to 10 MiB.",
  });
export type ComposerUploadAttachment = z.infer<typeof ComposerUploadAttachmentSchema>;

export const ComposerAttachmentSchema = z.discriminatedUnion("kind", [
  ComposerLinkAttachmentSchema,
  ComposerCodeAttachmentSchema,
  ComposerFileAttachmentSchema,
  ComposerImageAttachmentSchema,
  ComposerUploadAttachmentSchema,
]);
export type ComposerAttachment = z.infer<typeof ComposerAttachmentSchema>;

export const ComposerAttachmentListSchema = z
  .array(ComposerAttachmentSchema)
  .max(COMPOSER_ATTACHMENTS_MAX)
  .refine((attachments) => inlineAttachmentBytes(attachments) <= COMPOSER_ATTACHMENT_BYTES_MAX, {
    message: "Inline attachments together can be up to 256 KiB. Upload larger files instead.",
  })
  // Bound the actual stored representation, including base64 and JSON escaping, rather
  // than trusting caller-provided byte lengths. Leave room for the rest of the transcript row.
  .refine(
    (attachments) => new TextEncoder().encode(JSON.stringify(attachments)).byteLength <= 512 * 1024,
    {
      message: "Inline attachment data is too large. Upload larger files instead.",
    },
  );

/**
 * Stored transcript rows: the inline cap is enforced when a message is written, never when a
 * saved row is read, so a message saved under the earlier 10 MiB inline limit still opens.
 */
export const StoredComposerAttachmentListSchema = z
  .array(
    z.discriminatedUnion("kind", [
      ComposerLinkAttachmentSchema,
      ComposerCodeAttachmentSchema,
      ComposerFileAttachmentSchema,
      imageAttachmentSchema(14 * 1024 * 1024),
      ComposerUploadAttachmentSchema,
    ]),
  )
  .max(COMPOSER_ATTACHMENTS_MAX);

export function attachmentLabel(attachment: ComposerAttachment): string {
  switch (attachment.kind) {
    case "link":
      return attachment.label ?? attachment.url;
    case "code":
    case "file":
    case "image":
    case "upload":
      return attachment.name;
  }
}

export function attachmentByteLength(attachment: ComposerAttachment): number {
  switch (attachment.kind) {
    case "link":
      return new TextEncoder().encode(attachment.url).byteLength;
    case "code":
    case "file":
      return new TextEncoder().encode(attachment.text).byteLength;
    case "image":
    case "upload":
      return attachment.byteLength;
  }
}

/** Bytes carried inside the message itself; uploads are references and stay outside it. */
export function inlineAttachmentBytes(attachments: readonly ComposerAttachment[]): number {
  return attachments.reduce(
    (total, attachment) =>
      attachment.kind === "upload" ? total : total + attachmentByteLength(attachment),
    0,
  );
}

/**
 * A long paste becomes one code attachment and leaves the composer text empty.
 * Text beyond the attachment cap stays inline rather than silently losing its tail.
 */
const COMPOSER_IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export function isComposerImageMediaType(
  mediaType: string,
): mediaType is (typeof COMPOSER_IMAGE_MEDIA_TYPES)[number] {
  return COMPOSER_IMAGE_MEDIA_TYPES.some((candidate) => candidate === mediaType);
}

/**
 * Turn an already-read browser file into one attachment. Image bytes stay in the data URL.
 * Oversized and unsupported files return an error and no attachment.
 */
export type ComposerFileAttachmentResult =
  | { ok: true; attachment: ComposerAttachment }
  | { ok: false; error: string };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const GIF_SIGNATURE = [0x47, 0x49, 0x46, 0x38];

const hasPrefix = (bytes: Uint8Array, prefix: readonly number[]) =>
  bytes.length >= prefix.length && prefix.every((value, index) => bytes[index] === value);

const isWebp = (bytes: Uint8Array) =>
  bytes.length >= 12 &&
  bytes[0] === 0x52 &&
  bytes[1] === 0x49 &&
  bytes[2] === 0x46 &&
  bytes[3] === 0x46 &&
  bytes[8] === 0x57 &&
  bytes[9] === 0x45 &&
  bytes[10] === 0x42 &&
  bytes[11] === 0x50;

/** Decode a composer image and require its bytes to match the declared type and length. */
export function decodeComposerImage(attachment: {
  mediaType: (typeof COMPOSER_IMAGE_MEDIA_TYPES)[number];
  byteLength: number;
  dataUrl: string;
}): { ok: true; bytes: Uint8Array } | { ok: false; error: string } {
  const marker = `data:${attachment.mediaType};base64,`;
  if (!attachment.dataUrl.startsWith(marker)) {
    return { ok: false, error: "Image data must be a base64 data URL for its media type." };
  }
  const payload = attachment.dataUrl.slice(marker.length);
  if (payload.length === 0 || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
    return { ok: false, error: "Image data is not valid base64." };
  }
  let bytes: Uint8Array;
  try {
    const binary = atob(payload);
    bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return { ok: false, error: "Image data is not valid base64." };
  }
  if (bytes.byteLength !== attachment.byteLength || bytes.byteLength > COMPOSER_IMAGE_BYTES_MAX) {
    return { ok: false, error: "Image size does not match its declared length." };
  }
  const signatureMatches =
    (attachment.mediaType === "image/png" && hasPrefix(bytes, PNG_SIGNATURE)) ||
    (attachment.mediaType === "image/jpeg" && hasPrefix(bytes, JPEG_SIGNATURE)) ||
    (attachment.mediaType === "image/gif" && hasPrefix(bytes, GIF_SIGNATURE)) ||
    (attachment.mediaType === "image/webp" && isWebp(bytes));
  if (!signatureMatches) {
    return { ok: false, error: "Image bytes do not match the declared media type." };
  }
  return { ok: true, bytes };
}

export function composerAttachmentFromFile(input: {
  name: string;
  mediaType: string;
  byteLength: number;
  text?: string;
  dataUrl?: string;
}): ComposerFileAttachmentResult {
  if (input.mediaType.startsWith("image/")) {
    if (input.byteLength > COMPOSER_IMAGE_BYTES_MAX) {
      return {
        ok: false,
        error: `${input.name} is larger than ${Math.floor(COMPOSER_IMAGE_BYTES_MAX / (1024 * 1024))} MiB.`,
      };
    }
    if (!isComposerImageMediaType(input.mediaType)) {
      return { ok: false, error: `${input.name} must be a PNG, JPEG, GIF, or WebP image.` };
    }
    const parsed = ComposerAttachmentSchema.safeParse({
      kind: "image",
      name: input.name.trim() || "image",
      mediaType: input.mediaType,
      byteLength: input.byteLength,
      dataUrl: input.dataUrl ?? "",
    });
    if (!parsed.success || parsed.data.kind !== "image") {
      return {
        ok: false,
        error: parsed.success
          ? `${input.name} could not be attached.`
          : (parsed.error.issues[0]?.message ?? `${input.name} could not be attached.`),
      };
    }
    const decoded = decodeComposerImage(parsed.data);
    if (!decoded.ok) return decoded;
    return { ok: true, attachment: parsed.data };
  }

  if (input.byteLength > COMPOSER_ATTACHMENT_TEXT_MAX) {
    return {
      ok: false,
      error: `${input.name} is larger than ${COMPOSER_ATTACHMENT_TEXT_MAX.toLocaleString()} characters.`,
    };
  }
  const text = input.text ?? "";
  const parsed = ComposerAttachmentSchema.safeParse({
    kind: "file",
    name: input.name.trim() || "file",
    mediaType: input.mediaType.trim() || "text/plain",
    text,
    byteLength: new TextEncoder().encode(text).byteLength,
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? `${input.name} could not be attached.`,
    };
  }
  return { ok: true, attachment: parsed.data };
}

/**
 * Text the harness can read. No recorded pinned frame carries native image content, so an
 * image is included only when the platform has staged its bytes at `imagePaths[n]`. The
 * text names that file and never embeds the data URL.
 */
export function harnessAttachmentText(
  attachments: readonly ComposerAttachment[],
  imagePaths: readonly string[] = [],
  uploadPaths: Readonly<Record<string, string>> = {},
): string {
  if (attachments.length === 0) return "";
  let imageIndex = 0;
  const blocks = attachments.map((attachment) => {
    switch (attachment.kind) {
      case "link":
        return `Link: ${attachment.label ? `${attachment.label} ` : ""}${attachment.url}`;
      case "code":
        return `Code${attachment.language ? ` (${attachment.language})` : ""} ${attachment.name}:\n${attachment.text}`;
      case "file":
        return `File ${attachment.name} (${attachment.mediaType}, ${attachment.byteLength} bytes):\n${attachment.text}`;
      case "image": {
        const path = imagePaths[imageIndex];
        imageIndex += 1;
        if (path && !path.includes("\n") && !path.includes("..")) {
          return `Image ${attachment.name} (${attachment.mediaType}, ${attachment.byteLength} bytes). Read the image file at ${path}. The file contains the image; this text does not include its bytes.`;
        }
        return `Image ${attachment.name} (${attachment.mediaType}, ${attachment.byteLength} bytes). The image is stored on this message. This text channel does not include the image bytes.`;
      }
      case "upload": {
        const path = uploadPaths[attachment.id];
        const what = attachment.image ? "Image" : "File";
        if (path && !path.includes("\n") && !path.includes(".."))
          return `${what} ${attachment.name} (${attachment.mediaType}, ${attachment.byteLength} bytes). Read it at ${path}.`;
        return `${what} ${attachment.name} (${attachment.mediaType}, ${attachment.byteLength} bytes) was attached but could not be placed in the workspace.`;
      }
    }
  });
  return `\n\n[Attachments]\n${blocks.join("\n\n")}`;
}

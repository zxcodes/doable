import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pipeline } from "node:stream/promises";

import {
  COMPOSER_IMAGE_BYTES_MAX,
  COMPOSER_UPLOAD_BYTES_MAX,
  COMPOSER_UPLOAD_TTL_MS,
  ComposerUploadAttachmentSchema,
  harnessAttachmentText,
  type ComposerUploadAttachment,
} from "@doable/protocol/composer-attachment";
import { z } from "zod";

export class ComposerUploadError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 410 | 413,
  ) {
    super(message);
  }
}

function ownerRoot(ownerId: string) {
  const owner = createHash("sha256").update(ownerId).digest("hex");
  return resolve(process.env.DOABLE_UPLOAD_DIRECTORY ?? ".amp/in/local/uploads", owner);
}

// Doable's upload boundary checks actual bytes, not only the declared size.
function boundedComposerUploadStream(expected: number) {
  let received = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > expected)
        throw new ComposerUploadError("Upload exceeds its declared size.", 413);
      controller.enqueue(chunk);
    },
    flush() {
      if (received !== expected)
        throw new ComposerUploadError("Upload size does not match its declaration.", 400);
    },
  });
}

export async function createUpload(request: Request, ownerId: string) {
  const size = request.headers.get("x-doable-file-size");
  const mediaType = request.headers.get("content-type") ?? "";
  if (!size || !/^(0|[1-9]\d*)$/u.test(size))
    throw new ComposerUploadError("A strict integer file size is required.", 400);
  const byteLength = Number(size);
  const image = mediaType.toLowerCase().startsWith("image/");
  if (byteLength > (image ? COMPOSER_IMAGE_BYTES_MAX : COMPOSER_UPLOAD_BYTES_MAX))
    throw new ComposerUploadError("The file is too large.", 413);
  let name;
  try {
    name = decodeURIComponent(request.headers.get("x-doable-file-name") ?? "");
  } catch {
    throw new ComposerUploadError("The file name is invalid.", 400);
  }
  const parsed = ComposerUploadAttachmentSchema.safeParse({
    kind: "upload",
    id: crypto.randomUUID(),
    name,
    mediaType,
    byteLength,
    image,
    expiresAt: new Date(Date.now() + COMPOSER_UPLOAD_TTL_MS).toISOString(),
  });
  if (!parsed.success || /\p{Cc}/u.test(name) || !/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/u.test(mediaType))
    throw new ComposerUploadError("File metadata is not allowed.", 400);
  const length = request.headers.get("content-length");
  if (length !== null && length !== size)
    throw new ComposerUploadError("Content length does not match the file size.", 400);
  const dir = ownerRoot(ownerId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = resolve(dir, parsed.data.id);
  try {
    const body = (request.body ?? new Blob().stream()).pipeThrough(
      boundedComposerUploadStream(byteLength),
    );
    await pipeline(body, createWriteStream(path, { flags: "wx", mode: 0o600 }));
    await writeFile(`${path}.json`, JSON.stringify(parsed.data), { flag: "wx", mode: 0o600 });
  } catch (error) {
    await unlink(path).catch(() => undefined);
    throw error;
  }
  return parsed.data;
}

/** The owner's own upload, checked against its metadata and expiry before the body opens. */
export async function readUpload(ownerId: string, id: string) {
  const parsedId = z.uuid().safeParse(id);
  if (!parsedId.success) throw new ComposerUploadError("Upload not found.", 404);
  const path = resolve(ownerRoot(ownerId), parsedId.data);
  const stored = await readFile(`${path}.json`, "utf8").catch(() => null);
  if (!stored) throw new ComposerUploadError("Upload not found.", 404);
  const metadata = ComposerUploadAttachmentSchema.safeParse(JSON.parse(stored));
  if (!metadata.success || metadata.data.id !== parsedId.data)
    throw new ComposerUploadError("Upload not found.", 404);
  if (Date.parse(metadata.data.expiresAt) <= Date.now())
    throw new ComposerUploadError("Upload expired. Uploads are kept for 24 hours.", 410);
  const body = await openAsBlob(path).catch(() => null);
  if (!body || body.size !== metadata.data.byteLength)
    throw new ComposerUploadError("Upload not found.", 404);
  return { upload: metadata.data, body };
}

export async function stageUploads(
  ownerId: string,
  attachments: ComposerUploadAttachment[],
  runtime: URL,
  authority: string,
) {
  const sources = await Promise.all(
    attachments.map(async (ref) => {
      const path = resolve(ownerRoot(ownerId), ref.id);
      const stored = await readFile(`${path}.json`, "utf8").catch(() => null);
      if (!stored) throw new ComposerUploadError("Attached file is missing. Attach it again.", 404);
      const metadata = ComposerUploadAttachmentSchema.parse(JSON.parse(stored));
      if (JSON.stringify(metadata) !== JSON.stringify(ref))
        throw new ComposerUploadError("Attached file does not match its upload.", 400);
      if (Date.parse(metadata.expiresAt) <= Date.now())
        throw new ComposerUploadError("Upload expired. Attach the file again.", 410);
      const body = await openAsBlob(path).catch(() => null);
      if (!body || body.size !== ref.byteLength)
        throw new ComposerUploadError("Attached file is missing. Attach it again.", 404);
      return { ref, body };
    }),
  );
  const item = crypto.randomUUID();
  const paths: Record<string, string> = {};
  await sources.reduce(async (previous, { ref, body }) => {
    await previous;
    if (paths[ref.id]) return;
    const ext = /\.([a-z0-9]{1,12})$/iu.exec(ref.name)?.[1]?.toLowerCase() ?? "bin";
    const filename = `${ref.id}.${ext}`;
    const response = await fetch(new URL(`/attachments/${item}/${filename}`, runtime), {
      method: "PUT",
      headers: { authorization: `Bearer ${authority}` },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    await response.body?.cancel();
    if (response.status !== 204) throw new Error("Could not stage an attachment");
    paths[ref.id] = `/mnt/workspace/chat/attachments/${item}/${filename}`;
  }, Promise.resolve());
  return harnessAttachmentText(attachments, [], paths);
}

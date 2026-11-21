import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "doable-uploads-"));
process.env.DOABLE_UPLOAD_DIRECTORY = directory;
const { ComposerUploadError, createUpload, readUpload } = await import("./uploads.server");

afterAll(() => rm(directory, { recursive: true, force: true }));

function uploadRequest(bytes: Uint8Array<ArrayBuffer>, name: string, type: string) {
  return new Request("http://127.0.0.1/api/composer/uploads", {
    method: "POST",
    headers: {
      "content-type": type,
      "x-doable-file-name": encodeURIComponent(name),
      "x-doable-file-size": String(bytes.byteLength),
    },
    body: bytes,
  });
}

async function readError(read: Promise<unknown>) {
  const error = await read.then(
    () => null,
    (caught: Error) => caught,
  );
  return error instanceof ComposerUploadError ? error.status : error;
}

test("an upload reads back only for its owner and only before it expires", async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const upload = await createUpload(uploadRequest(bytes, "shot.png", "image/png"), "owner-a");

  const read = await readUpload("owner-a", upload.id);
  expect(read.upload).toEqual(upload);
  expect(new Uint8Array(await read.body.arrayBuffer())).toEqual(bytes);

  expect(await readError(readUpload("owner-b", upload.id))).toBe(404);
  expect(await readError(readUpload("owner-a", "../owner-b"))).toBe(404);
  expect(await readError(readUpload("owner-a", crypto.randomUUID()))).toBe(404);

  const metadata = join(
    directory,
    new Bun.CryptoHasher("sha256").update("owner-a").digest("hex"),
    `${upload.id}.json`,
  );
  await writeFile(
    metadata,
    JSON.stringify({ ...upload, expiresAt: new Date(Date.now() - 1000).toISOString() }),
  );
  expect(await readError(readUpload("owner-a", upload.id))).toBe(410);
});

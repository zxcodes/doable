import {
  COMPOSER_ATTACHMENTS_MAX,
  COMPOSER_IMAGE_BYTES_MAX,
  COMPOSER_UPLOAD_BYTES_MAX,
  isComposerImageMediaType,
  type ComposerUploadAttachment,
} from "@doable/protocol/composer-attachment";
import { useEffect, useRef, useState } from "react";

import { formatComposerBytes, uploadComposerFile } from "./composer-uploads";

export type PreviewImage = { name: string; dataUrl: string };

/** A file in the draft: uploading, failed (with its reason), or uploaded as a reference. */
export type DraftFile = {
  key: string;
  file: File;
  /** Local data URL for a renderable image, read from the file itself (Doable's preview). */
  preview?: PreviewImage;
  upload?: ComposerUploadAttachment;
  error?: string;
};

const uploadFailed = "File upload failed. Retry or remove the file.";

function readDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () =>
      // readAsDataURL settles with a string; anything else is a failed read.
      reader.result === null || reader.result instanceof ArrayBuffer
        ? reject(new Error("Could not read image"))
        : resolve(reader.result),
    );
    reader.addEventListener("error", () =>
      reject(reader.error ?? new Error("Could not read image")),
    );
    reader.readAsDataURL(file);
  });
}

/** Per-file uploads with retry; the draft owns these files until they are sent or removed. */
export function useDraftFiles(onError: (message: string | undefined) => void) {
  const [files, setFiles] = useState<DraftFile[]>([]);
  // In-flight requests, aborted when their file leaves the draft or the composer unmounts.
  const requests = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const inFlight = requests.current;
    return () => {
      for (const controller of inFlight.values()) controller.abort();
      inFlight.clear();
    };
  }, []);
  const settle = (key: string, change: Partial<DraftFile>) =>
    setFiles((current) =>
      current.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)),
    );
  async function start(key: string, file: File) {
    requests.current.get(key)?.abort();
    const controller = new AbortController();
    requests.current.set(key, controller);
    settle(key, { error: undefined, upload: undefined });
    try {
      const upload = await uploadComposerFile(file, { signal: controller.signal });
      if (!controller.signal.aborted) settle(key, { upload });
    } catch (error) {
      if (!controller.signal.aborted)
        settle(key, { error: error instanceof Error ? error.message : uploadFailed });
    }
  }
  function add(list: File[]) {
    if (!list.length) return;
    onError(undefined);
    if (files.length + list.length > COMPOSER_ATTACHMENTS_MAX) {
      onError(`A message can carry up to ${COMPOSER_ATTACHMENTS_MAX} files.`);
      return;
    }
    const added: DraftFile[] = [];
    for (const file of list) {
      const limit = file.type.toLowerCase().startsWith("image/")
        ? COMPOSER_IMAGE_BYTES_MAX
        : COMPOSER_UPLOAD_BYTES_MAX;
      if (file.size > limit) onError(`${file.name} is larger than ${formatComposerBytes(limit)}.`);
      else added.push({ key: crypto.randomUUID(), file });
    }
    setFiles((current) => [...current, ...added]);
    for (const { key, file } of added) {
      void start(key, file);
      // An unreadable image still uploads; it shows as a chip instead of a thumbnail.
      if (isComposerImageMediaType(file.type))
        readDataUrl(file).then(
          (dataUrl) => settle(key, { preview: { name: file.name, dataUrl } }),
          () => undefined,
        );
    }
  }
  function release(keys: ReadonlySet<string>) {
    for (const key of keys) {
      requests.current.get(key)?.abort();
      requests.current.delete(key);
    }
    setFiles((current) => current.filter((entry) => !keys.has(entry.key)));
  }
  function retry(key: string) {
    const entry = files.find((candidate) => candidate.key === key);
    if (entry) void start(key, entry.file);
  }
  return { files, add, release, retry };
}

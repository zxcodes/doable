import { constants } from "node:fs";
import { open } from "node:fs/promises";

// Dev-server errors in the preview log, for the stage's "Fix it" notice. The runtime reads the
// log as it grows, scans each burst of new lines, and journals `preview-error` once the burst
// settles while no turn runs, then `preview-error-cleared` when the app recovers or a turn starts.

const errorLine =
  /Internal server error|Failed to resolve import|Pre-transform error|\[plugin:|\b(?:SyntaxError|ReferenceError|TypeError)\b|^\s*Error:|^npm (?:ERR!|error) /u;
// Vite reports these once the app serves again: an update, a reload or a fresh start.
const recoveryLine =
  /\bhmr update\b|\bpage reload\b|\bready in\b|\bserver restarted\b|optimized dependencies changed|new dependencies optimized/iu;
// The timestamp, `[vite]`, the environment and the error label Vite puts before the message.
const linePrefix =
  /^\s*(?:\d{1,2}:\d{2}:\d{2}(?:\s*[AP]M)?\s*)?(?:\[vite\]\s*)?(?:\((?:client|ssr)\)\s*)?(?:(?:Internal server error|Pre-transform error):\s*)?/iu;

export const summaryLimit = 200;
export const tailLines = 60;
export const tailBytes = 8 * 1024;

/** The first meaningful line of the error that starts at `lines[at]`, at most 200 characters. */
function summaryAt(lines, at) {
  for (let i = at; i < Math.min(lines.length, at + 4); i++) {
    const text = lines[i].replace(linePrefix, "").trim();
    if (text) return text.slice(0, summaryLimit);
  }
  return "The dev server reported an error.";
}

/**
 * Scans new log lines in order. Returns the burst's state: `undefined` while nothing changed
 * it, `null` once the app recovered, or the summary of the first error since the last recovery.
 */
export function scanPreviewLog(text, state) {
  const lines = text.split(/\r\n|\r|\n/u);
  let result = state;
  lines.forEach((line, at) => {
    if (recoveryLine.test(line)) result = null;
    else if (typeof result !== "string" && errorLine.test(line)) result = summaryAt(lines, at);
  });
  return result;
}

/** The end of the log for the agent: the last 60 lines, at most 8 KB. */
export function previewTail(text) {
  let tail = text.trimEnd().split(/\r\n|\r|\n/u).slice(-tailLines).join("\n");
  while (Buffer.byteLength(tail) > tailBytes) tail = tail.slice(tail.indexOf("\n") + 1 || 1);
  return tail;
}

/**
 * What the journal needs now: a `preview-error` for an error it has not recorded, a clear once
 * the error is gone, or nothing. Nothing is recorded while a turn runs.
 */
export function previewRecord({ active, pending, recorded }) {
  if (active) return null;
  if (pending && pending !== recorded) return "preview-error";
  if (!pending && recorded) return "preview-error-cleared";
  return null;
}

/**
 * Reads what the log gained since `offset`, at most 256 KB of it. A shorter file was rewritten
 * by a new server, so it is read from the start.
 */
export async function readLogFrom(path, offset) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
  if (!fd) return { text: "", offset: 0, rewritten: offset > 0 };
  try {
    const stat = await fd.stat();
    if (!stat.isFile()) return { text: "", offset, rewritten: false };
    const rewritten = stat.size < offset;
    const from = Math.max(rewritten ? 0 : offset, stat.size - 256 * 1024);
    if (from >= stat.size) return { text: "", offset: stat.size, rewritten };
    const buffer = Buffer.alloc(stat.size - from);
    const { bytesRead } = await fd.read({ buffer, position: from });
    return { text: buffer.subarray(0, bytesRead).toString("utf8"), offset: from + bytesRead, rewritten };
  } finally {
    await fd.close();
  }
}

import { createReadStream } from "node:fs";
import { appendFile, open, stat } from "node:fs/promises";
import { createInterface } from "node:readline";

// The append-only event log. Each record is one JSON line written with its newline, so a crash
// mid-append leaves at most one torn final line. Reading skips any line that is not a record;
// boot ends a torn line first, so the next record never fuses with it.

/** Ends a torn final line so the next append starts its own; true when it had to. */
export async function repairJournal(path) {
  const handle = await open(path, "r").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!handle) return false;
  let torn = false;
  try {
    const { size } = await handle.stat();
    if (size > 0) {
      const last = Buffer.alloc(1);
      await handle.read(last, 0, 1, size - 1);
      torn = last[0] !== 0x0a;
    }
  } finally {
    await handle.close();
  }
  if (torn) await appendFile(path, "\n");
  return torn;
}

const isRecord = (value) =>
  value !== null && typeof value === "object" && Number.isSafeInteger(value.index) && typeof value.kind === "string";

/** Yields every record in order; a line that is not one (a torn write) is skipped and reported. */
export async function* readJournal(path, onSkip = () => {}) {
  if (!(await stat(path).catch(() => null))) return;
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line) continue;
      let record;
      try { record = JSON.parse(line); } catch { record = null; }
      if (isRecord(record)) yield record;
      else onSkip();
    }
  } finally {
    lines.close();
  }
}

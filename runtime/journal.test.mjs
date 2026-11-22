import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { readJournal, repairJournal } from "./journal.mjs";

const line = (index, kind = "message") => `${JSON.stringify({ index, at: "2026-11-22T00:00:00.000Z", kind, data: {} })}\n`;

async function collect(path) {
  let skipped = 0;
  const records = [];
  for await (const record of readJournal(path, () => skipped++)) records.push(record.index);
  return { records, skipped };
}

test("a torn final line is skipped, ended at boot, and the next record reads back", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doable-journal-"));
  try {
    const path = join(dir, "events.jsonl");
    await writeFile(path, `${line(1)}${line(2)}{"index":3,"at":"2026-11-2`);
    assert.deepEqual(await collect(path), { records: [1, 2], skipped: 1 });

    assert.equal(await repairJournal(path), true);
    assert.equal(await repairJournal(path), false);
    await writeFile(path, line(3, "end"), { flag: "a" });
    assert.deepEqual(await collect(path), { records: [1, 2, 3], skipped: 1 });
    assert.match(await readFile(path, "utf8"), /2026-11-2\n\{"index":3/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a missing or empty journal reads as no records and needs no repair", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doable-journal-"));
  try {
    const path = join(dir, "events.jsonl");
    assert.equal(await repairJournal(path), false);
    assert.deepEqual(await collect(path), { records: [], skipped: 0 });
    await writeFile(path, "");
    assert.equal(await repairJournal(path), false);
    assert.deepEqual(await collect(path), { records: [], skipped: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { previewRecord, previewTail, readLogFrom, scanPreviewLog, summaryLimit } from "./preview-errors.mjs";

// Vite 7's terminal output for a missing package, then the fix that follows it.
const missingImport = [
  "10:32:01 AM [vite] (client) Pre-transform error: Failed to resolve import \"date-fns/format\" from \"src/PickupSlots.jsx\". Does the file exist?",
  "  Plugin: vite:import-analysis",
  "  File: /mnt/workspace/chat/app/src/PickupSlots.jsx:1:19",
  "10:32:01 AM [vite] Internal server error: Failed to resolve import \"date-fns/format\" from \"src/PickupSlots.jsx\". Does the file exist?",
].join("\n");
const summary = "Failed to resolve import \"date-fns/format\" from \"src/PickupSlots.jsx\". Does the file exist?";

test("a burst of error lines settles on its first meaningful line", () => {
  assert.equal(scanPreviewLog(missingImport, undefined), summary);
  assert.equal(scanPreviewLog("  VITE v7.3.8  ready in 312 ms\n", undefined), null);
  assert.equal(scanPreviewLog("10:30:00 AM [vite] (client) hmr update /src/App.jsx\n", undefined), null);
  assert.equal(scanPreviewLog("Local: http://localhost:5173/\n", undefined), undefined);
});

test("the newest error after a recovery wins, and a recovery clears an earlier error", () => {
  const fixed = `${missingImport}\n10:33:10 AM [vite] ✨ new dependencies optimized: date-fns\n`;
  assert.equal(scanPreviewLog(fixed, undefined), null);
  const again = `${fixed}10:34:00 AM [vite] (client) hmr update /src/App.jsx\nReferenceError: slots is not defined\n`;
  assert.equal(scanPreviewLog(again, undefined), "ReferenceError: slots is not defined");
  // A burst read over several polls keeps its first error.
  assert.equal(scanPreviewLog("TypeError: x is not a function\n", summary), summary);
});

test("detects startup failures and caps the summary", () => {
  assert.equal(
    scanPreviewLog("error when starting dev server:\nError: Port 5173 is already in use\n", undefined),
    "Error: Port 5173 is already in use",
  );
  assert.equal(scanPreviewLog("npm error Missing script: \"dev\"\n", undefined), "npm error Missing script: \"dev\"");
  const long = scanPreviewLog(`SyntaxError: ${"x".repeat(400)}\n`, undefined);
  assert.equal(long.length, summaryLimit);
  // An error label alone takes the message from the next line.
  assert.equal(scanPreviewLog("[vite] Internal server error:\n  Unexpected token (3:4)\n", undefined), "Unexpected token (3:4)");
});

test("the tail keeps the last 60 lines within 8 KB", () => {
  const lines = Array.from({ length: 100 }, (_, line) => `line ${line}`);
  const tail = previewTail(`${lines.join("\n")}\n\n`);
  assert.equal(tail.split("\n").length, 60);
  assert.equal(tail.split("\n").at(-1), "line 99");
  const wide = previewTail(Array.from({ length: 60 }, () => "y".repeat(500)).join("\n"));
  assert.ok(Buffer.byteLength(wide) <= 8 * 1024);
  assert.ok(wide.endsWith("y"));
});

test("records an error once while idle, and clears it once it is gone", () => {
  assert.equal(previewRecord({ active: true, pending: summary, recorded: null }), null);
  assert.equal(previewRecord({ active: false, pending: summary, recorded: null }), "preview-error");
  assert.equal(previewRecord({ active: false, pending: summary, recorded: summary }), null);
  assert.equal(previewRecord({ active: false, pending: "TypeError: y", recorded: summary }), "preview-error");
  assert.equal(previewRecord({ active: false, pending: null, recorded: summary }), "preview-error-cleared");
  assert.equal(previewRecord({ active: true, pending: null, recorded: summary }), null);
  assert.equal(previewRecord({ active: false, pending: null, recorded: null }), null);
});

test("reads only what the log gained, and from the start once it is rewritten", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doable-preview-"));
  const log = join(dir, "preview.log");
  try {
    assert.deepEqual(await readLogFrom(log, 0), { text: "", offset: 0, rewritten: false });
    await writeFile(log, "first\n");
    const first = await readLogFrom(log, 0);
    assert.deepEqual(first, { text: "first\n", offset: 6, rewritten: false });
    await writeFile(log, "first\nsecond\n");
    assert.deepEqual(await readLogFrom(log, first.offset), { text: "second\n", offset: 13, rewritten: false });
    await writeFile(log, "new\n");
    assert.deepEqual(await readLogFrom(log, 13), { text: "new\n", offset: 4, rewritten: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";

import { compactFrame } from "./frames.mjs";

// Shape of Claude Code 2.1.330's settlement for a Read of an attached PNG.
const imageRead = (data) => ({
  type: "user",
  message: { role: "user", content: [{
    type: "tool_result", tool_use_id: "toolu_image",
    content: [{ type: "image", source: { type: "base64", media_type: "image/png", data } }],
  }] },
  parent_tool_use_id: null,
  session_id: "session-1",
  tool_use_result: { type: "image", file: { base64: data, type: "image/png", originalSize: data.length } },
});

test("keeps a large image read's settlement and drops its bytes", () => {
  const frame = imageRead("A".repeat(600 * 1024));
  const compact = compactFrame(frame, Buffer.byteLength(JSON.stringify(frame)));
  assert.ok(compact);
  assert.equal(compact.message.content[0].tool_use_id, "toolu_image");
  assert.deepEqual(compact.message.content[0].content, [{ type: "image", source: { type: "omitted" } }]);
  assert.equal("tool_use_result" in compact, false);
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 1024);
});

test("passes small frames through and still drops oversized non-tool frames", () => {
  const small = imageRead("AAAA");
  assert.equal(compactFrame(small, Buffer.byteLength(JSON.stringify(small))), small);
  const assistant = { type: "assistant", message: { content: [{ type: "text", text: "x".repeat(300 * 1024) }] } };
  assert.equal(compactFrame(assistant, Buffer.byteLength(JSON.stringify(assistant))), null);
});

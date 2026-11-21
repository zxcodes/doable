// Journal records stay small enough to replay. An image Read returns its base64 in the
// tool_result and again in tool_use_result; dropping the whole frame left the tool running
// until the turn ended and then showed it as failed. Keep the settlement, drop the bytes.
const frameLimit = 256 * 1024;
const toolTextLimit = 64 * 1024;
const compactBlock = (block) => block?.type === "image"
  ? { type: "image", source: { type: "omitted" } }
  : typeof block?.text === "string" && block.text.length > toolTextLimit
    ? { ...block, text: block.text.slice(-toolTextLimit) }
    : block;
export function compactFrame(frame, bytes) {
  if (bytes <= frameLimit) return frame;
  if (frame?.type !== "user" || !Array.isArray(frame.message?.content)) return null;
  const content = frame.message.content.map((block) => {
    if (block?.type !== "tool_result") return block;
    if (typeof block.content === "string") return { ...block, content: block.content.slice(-toolTextLimit) };
    return Array.isArray(block.content) ? { ...block, content: block.content.map(compactBlock) } : block;
  });
  const { tool_use_result: _omitted, ...rest } = frame;
  const compact = { ...rest, message: { ...frame.message, content } };
  return Buffer.byteLength(JSON.stringify(compact)) <= frameLimit ? compact : null;
}

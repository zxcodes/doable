import type { JsonValue } from "@doable/protocol/contracts";
import {
  FileChangeKindSchema,
  TranscriptItemSchema,
  type TranscriptItem,
} from "@doable/protocol/transcript";
import { z } from "zod";

import {
  AssistantFrameSchema,
  EnvelopeSchema,
  RateLimitFrameSchema,
  ResultFrameSchema,
  StreamEventFrameSchema,
  UserFrameSchema,
  type WireContentBlock,
} from "./frames";

const COMMAND_OUTPUT_TAIL = 64 * 1024;
const MESSAGE_TEXT_MAX = 2_000_000;
/** Stored tool input/output bound; oversized payloads degrade to a marker string, never unbounded. */
const TOOL_IO_MAX = 200_000;

const TRUNCATION_MARKER = "[truncated: earlier text omitted]\n";
const tail = (text: string, max: number) =>
  text.length > max
    ? TRUNCATION_MARKER + text.slice(text.length - max + TRUNCATION_MARKER.length)
    : text;

/** Store harness payloads only when they serialize within the transcript bound. */
const boundJson = (value: JsonValue | undefined): JsonValue | null => {
  if (value === undefined) return null;
  const s = JSON.stringify(value);
  if (s === undefined) return null;
  return s.length <= TOOL_IO_MAX ? value : `<payload exceeds ${TOOL_IO_MAX} bytes>`;
};

/** Non-text tool_result content is stored serialized, truncated to the bound. */
const boundJsonText = (value: WireContentBlock["content"]): string | null => {
  if (value === undefined) return null;
  const s = JSON.stringify(value);
  if (s === undefined) return null;
  return tail(s, TOOL_IO_MAX);
};

const textFromContent = (content: WireContentBlock["content"]): string => {
  if (!Array.isArray(content)) return content ?? "";
  const parts: string[] = [];
  for (const b of content) {
    // Schema already bounds text to string | undefined.
    if (b.text !== undefined) parts.push(b.text);
  }
  return parts.join("");
};

/** A Read of an image settles with image blocks only; keep their bytes out of the transcript. */
const imageCount = (content: WireContentBlock["content"]) =>
  Array.isArray(content) ? content.filter((block) => block.type === "image").length : 0;

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const FilePathSchema = z.string().min(1).max(4000);
const CommandTextSchema = z.string();

const EXIT_CODE = /^Exit code (\d+)/;
const TOOL_USE_ERROR = /^<tool_use_error>([\s\S]*)<\/tool_use_error>$/u;
const INTERRUPT_MARKER = /^\[Request interrupted by user(?: for tool use)?\]$/u;
const TOOL_REJECTED = "The user doesn't want to proceed with this tool use.";
const WriteResultSchema = z.looseObject({
  type: z.enum(["create", "update"]),
  originalFile: z.string().nullish(),
});
const PatchSchema = z.looseObject({
  structuredPatch: z.array(
    z.object({
      oldStart: z.number(),
      oldLines: z.number(),
      newStart: z.number(),
      newLines: z.number(),
      lines: z.array(z.string()),
    }),
  ),
});

/** Doable's Codex runtime journals each file change as Claude's Edit/Write with Codex's own kind
 * and diff (an add's diff is the new file's content). */
const CodexChangeSchema = z.looseObject({
  codexChange: z.object({ kind: FileChangeKindSchema, diff: z.string().nullable() }),
});

function filePatch(content: string, marker: "+" | "-") {
  return content
    ? content
        .replace(/\n$/u, "")
        .split("\n")
        .map((line) => marker + line)
        .join("\n")
    : "";
}

/** One instance per Doable turn; supply the durable turn ID and its ISO start timestamp. */
export function createClaudeTranscript(options: { turnId: string; startedAt: string }) {
  return new ClaudeTranscript(options.turnId, options.startedAt);
}

class ClaudeTranscript {
  private readonly items = new Map<string, TranscriptItem>();
  private readonly streamTools = new Map<number, { id: string; json: string }>();
  private readonly writes = new Map<string, string>();
  private streamMsgId: string | null = null;
  private streamBlockIndex: number | null = null;
  interrupted = false;
  limited = false;
  resetsAt: number | undefined;
  error: string | undefined;

  constructor(
    private readonly turnId: string,
    private readonly startedAt: string,
  ) {}

  ingest(frame: JsonValue, at = this.startedAt): TranscriptItem[] {
    const envelope = EnvelopeSchema.safeParse(frame);
    if (!envelope.success) return [];
    switch (envelope.data.type) {
      case "assistant":
        return this.onAssistant(frame, at);
      case "stream_event":
        return this.onStreamEvent(frame, at);
      case "user": {
        const parsed = UserFrameSchema.safeParse(frame);
        if (!parsed.success || parsed.data.parent_tool_use_id) return [];
        // The web app owns the authored prompt. User envelopes only settle tools here.
        return (parsed.data.message.content ?? []).flatMap((block) =>
          block.type === "tool_result"
            ? this.mapToolResult(block, parsed.data.tool_use_result, at)
            : [],
        );
      }
      case "rate_limit_event": {
        const limit = RateLimitFrameSchema.safeParse(frame);
        if (limit.success) {
          this.limited = true;
          this.resetsAt = limit.data.rate_limit_info.resetsAt;
        }
        return [];
      }
      case "result": {
        const result = ResultFrameSchema.safeParse(frame);
        if (!result.success) return [];
        const { terminal_reason: reason, result: text, errors, is_error: failed } = result.data;
        this.interrupted = reason === "aborted_streaming" || reason === "aborted_tools";
        if (failed && !this.interrupted) {
          this.limited ||= result.data.api_error_status === 429;
          this.error = (text || errors?.join("; ") || this.error)?.slice(0, 4000);
        }
        return this.finish();
      }
      default:
        return [];
    }
  }

  /** Also called by the host if the transport ends without a Claude result. */
  finish(): TranscriptItem[] {
    this.streamMsgId = null;
    this.streamBlockIndex = null;
    this.streamTools.clear();
    const updates: TranscriptItem[] = [];
    for (const item of this.items.values()) {
      if (item.kind === "assistant_message" && item.streaming) {
        updates.push(...this.upsert({ ...item, streaming: false }));
      } else if (item.kind === "tool_call" && item.status === "running") {
        updates.push(...this.upsert({ ...item, status: "failed" }));
      } else if (
        (item.kind === "command" && item.status === "running") ||
        (item.kind === "file_change" && item.status === "proposed")
      ) {
        updates.push(
          ...this.upsert({
            ...item,
            status: this.interrupted ? "declined" : "failed",
          }),
        );
      }
    }
    return updates;
  }

  private onAssistant(frame: JsonValue, at: string): TranscriptItem[] {
    const parsed = AssistantFrameSchema.safeParse(frame);
    if (!parsed.success || parsed.data.parent_tool_use_id) return [];
    if (parsed.data.is_api_error_message || parsed.data.error) {
      this.error =
        parsed.data.message.content?.find((block) => block.type === "text")?.text ??
        parsed.data.error;
      return [];
    }
    const { message, uuid } = parsed.data;
    const msgId = message.id ?? uuid;
    const content = message.content ?? [];
    return content.flatMap((block, index) => {
      if (block.type === "tool_use") return this.mapToolUse(block, at);
      // Thinking and unknown blocks are not public transcript content.
      if (block.type !== "text" || block.text === undefined || !msgId) return [];
      // With partial messages Claude emits one completed block, not a full message.
      const blockIndex =
        content.length === 1 && msgId === this.streamMsgId
          ? (this.streamBlockIndex ?? index)
          : index;
      return this.upsert({
        ...this.base(`text:${msgId}:${blockIndex}`, at),
        kind: "assistant_message",
        nativeMessageId: uuid?.slice(0, 256),
        text: block.text,
        streaming: false,
      });
    });
  }

  private onStreamEvent(frame: JsonValue, at: string): TranscriptItem[] {
    const parsed = StreamEventFrameSchema.safeParse(frame);
    if (!parsed.success || parsed.data.parent_tool_use_id) return [];
    const { event } = parsed.data;
    switch (event.type) {
      case "message_start":
        this.streamMsgId = event.message?.id ?? null;
        this.streamBlockIndex = null;
        return [];
      case "message_stop":
        this.streamMsgId = null;
        this.streamBlockIndex = null;
        return [];
      default:
        break;
    }
    if (this.streamMsgId === null || event.index === undefined) return [];
    const id = `text:${this.streamMsgId}:${event.index}`;
    if (event.type === "content_block_start") {
      this.streamBlockIndex = event.index;
      if (event.content_block?.type === "text") {
        return this.upsert({
          ...this.base(id, at),
          kind: "assistant_message",
          text: "",
          streaming: true,
        });
      }
      if (
        event.content_block?.type === "tool_use" &&
        event.content_block.id &&
        event.content_block.name
      ) {
        this.streamTools.set(event.index, { id: event.content_block.id, json: "" });
        return this.upsert({
          ...this.base(event.content_block.id, at),
          kind: "tool_call",
          tool: event.content_block.name,
          status: "running",
          input: null,
          output: null,
        });
      }
    }
    if (event.type === "content_block_stop") this.streamTools.delete(event.index);
    if (event.delta?.type === "input_json_delta" && event.delta.partial_json !== undefined) {
      const tool = this.streamTools.get(event.index);
      const entry = tool && this.items.get(tool.id);
      if (!tool || entry?.kind !== "tool_call") return [];
      tool.json = tail(tool.json + event.delta.partial_json, TOOL_IO_MAX);
      return this.upsert({ ...entry, input: tool.json });
    }
    const prior = this.items.get(id);
    if (prior?.kind !== "assistant_message" || !prior.streaming) return [];
    if (event.type === "content_block_stop") return this.upsert({ ...prior, streaming: false });
    if (
      event.type === "content_block_delta" &&
      event.delta?.type === "text_delta" &&
      event.delta.text !== undefined
    ) {
      return this.upsert({ ...prior, text: tail(prior.text + event.delta.text, MESSAGE_TEXT_MAX) });
    }
    return [];
  }

  private mapToolUse(block: WireContentBlock, at: string): TranscriptItem[] {
    const id = block.id;
    const name = block.name;
    if (!id || !name) return [];
    const input = block.input;
    if (name === "Bash") {
      return this.upsert({
        ...this.base(id, at),
        kind: "command",
        command: CommandTextSchema.safeParse(input?.command).data ?? "",
        cwd: null,
        status: "running",
        exitCode: null,
        output: "",
        durationMs: null,
      });
    }
    const path = FilePathSchema.safeParse(input?.file_path ?? input?.notebook_path);
    if (FILE_TOOLS.has(name) && path.success) {
      const content = z.string().safeParse(input?.content);
      if (name === "Write" && content.success) this.writes.set(id, content.data);
      return this.upsert({
        ...this.base(id, at),
        kind: "file_change",
        status: "proposed",
        // A Write can create or overwrite; wait for the tool result before classifying it.
        changes: [{ path: path.data, kind: "update", diff: null }],
      });
    }
    return this.upsert({
      ...this.base(id, at),
      kind: "tool_call",
      tool: name,
      status: "running",
      input: boundJson(input),
      output: null,
    });
  }

  private mapToolResult(
    block: WireContentBlock,
    result: JsonValue | undefined,
    at: string,
  ): TranscriptItem[] {
    const prior = block.tool_use_id ? this.items.get(block.tool_use_id) : undefined;
    if (!prior) return [];
    const failed = block.is_error === true;
    const raw = textFromContent(block.content);
    const interrupted =
      failed && (INTERRUPT_MARKER.test(raw.trim()) || raw.startsWith(TOOL_REJECTED));
    // Claude wraps its own tool failures ("No such tool available", "File does not exist")
    // in <tool_use_error>; the message inside is what the owner should read.
    const unwrapped = failed ? TOOL_USE_ERROR.exec(raw.trim())?.[1]?.trim() : undefined;
    const text = tail(unwrapped ?? raw, COMMAND_OUTPUT_TAIL);
    switch (prior.kind) {
      case "command":
        return this.upsert({
          ...prior,
          status: interrupted ? "declined" : failed ? "failed" : "completed",
          // Verified on 2.1.296 (fixture bash-exit): a non-zero exit is an error result whose
          // text starts "Exit code N"; any other result is a zero exit.
          exitCode: failed ? Number(EXIT_CODE.exec(raw.trim())?.[1] ?? Number.NaN) || null : 0,
          output: text,
          durationMs: Math.max(0, Date.parse(at) - Date.parse(prior.createdAt)),
        });
      case "file_change": {
        const original = this.writes.get(prior.id);
        this.writes.delete(prior.id);
        const codex = CodexChangeSchema.safeParse(result).data?.codexChange;
        if (codex)
          return this.upsert({
            ...prior,
            status: failed ? "failed" : "applied",
            changes: prior.changes.map((change) => ({
              ...change,
              kind: codex.kind,
              diff: !failed && codex.diff ? tail(codex.diff, TOOL_IO_MAX) : null,
            })),
          });
        const write = WriteResultSchema.safeParse(result).data;
        const patch = PatchSchema.safeParse(result).data;
        const diff =
          patch?.structuredPatch
            .map((hunk) =>
              [
                `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
                ...hunk.lines,
              ].join("\n"),
            )
            .join("\n") ||
          (write &&
          original !== undefined &&
          (write.type === "create" ||
            (write.originalFile !== null && write.originalFile !== undefined))
            ? [filePatch(write.originalFile ?? "", "-"), filePatch(original, "+")]
                .filter(Boolean)
                .join("\n")
            : null);
        return this.upsert({
          ...prior,
          status: interrupted ? "declined" : failed ? "failed" : "applied",
          changes: failed
            ? prior.changes
            : prior.changes.map((change) => ({
                ...change,
                kind: write?.type === "create" ? "add" : change.kind,
                diff: diff ? tail(diff, TOOL_IO_MAX) : null,
              })),
        });
      }
      case "tool_call": {
        const images = imageCount(block.content);
        return this.upsert({
          ...prior,
          status: failed ? "failed" : "completed",
          output:
            text !== ""
              ? text
              : images
                ? images === 1
                  ? "1 image"
                  : `${images} images`
                : boundJsonText(block.content),
        });
      }
      default:
        return [];
    }
  }

  private base(id: string, at: string) {
    return {
      id,
      executionId: this.turnId,
      revision: 0,
      createdAt: at,
      turn: { turnId: this.turnId },
    };
  }

  private upsert(item: TranscriptItem): TranscriptItem[] {
    const current = this.items.get(item.id);
    const next = TranscriptItemSchema.safeParse({
      ...item,
      createdAt: current?.createdAt ?? item.createdAt,
      revision: (current?.revision ?? -1) + 1,
    });
    if (!next.success) return [];
    this.items.set(item.id, next.data);
    return [next.data];
  }
}

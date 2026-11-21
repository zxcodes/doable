import type { JsonValue } from "@doable/protocol/contracts";
import { TranscriptItemSchema, type TranscriptItem } from "@doable/protocol/transcript";
import { z } from "zod";

import {
  AssistantFrameSchema,
  EnvelopeSchema,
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

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const FilePathSchema = z.string().min(1).max(4000);
const CommandTextSchema = z.string();

const EXIT_CODE = /^Exit code (\d+)/;
const TOOL_USE_ERROR = /^<tool_use_error>([\s\S]*)<\/tool_use_error>$/u;

/** One instance per Doable turn; supply the durable turn ID and its ISO start timestamp. */
export function createClaudeTranscript(options: { turnId: string; startedAt: string }) {
  return new ClaudeTranscript(options.turnId, options.startedAt);
}

class ClaudeTranscript {
  private readonly items = new Map<string, TranscriptItem>();
  private streamMsgId: string | null = null;
  private streamBlockIndex: number | null = null;

  constructor(
    private readonly turnId: string,
    private readonly startedAt: string,
  ) {}

  ingest(frame: JsonValue): TranscriptItem[] {
    const envelope = EnvelopeSchema.safeParse(frame);
    if (!envelope.success) return [];
    switch (envelope.data.type) {
      case "assistant":
        return this.onAssistant(frame);
      case "stream_event":
        return this.onStreamEvent(frame);
      case "user": {
        const parsed = UserFrameSchema.safeParse(frame);
        if (!parsed.success || parsed.data.parent_tool_use_id) return [];
        // The web app owns the authored prompt. User envelopes only settle tools here.
        return (parsed.data.message.content ?? []).flatMap((block) =>
          block.type === "tool_result" ? this.mapToolResult(block) : [],
        );
      }
      case "result":
        // A Claude result ends this invocation, not the surrounding build/publish turn.
        return ResultFrameSchema.safeParse(frame).success ? this.finish() : [];
      default:
        return [];
    }
  }

  /** Also called by the host if the transport ends without a Claude result. */
  finish(): TranscriptItem[] {
    this.streamMsgId = null;
    this.streamBlockIndex = null;
    const updates: TranscriptItem[] = [];
    for (const item of this.items.values()) {
      if (item.kind === "assistant_message" && item.streaming) {
        updates.push(...this.upsert({ ...item, streaming: false }));
      } else if (
        ((item.kind === "tool_call" || item.kind === "command") && item.status === "running") ||
        (item.kind === "file_change" && item.status === "proposed")
      ) {
        updates.push(...this.upsert({ ...item, status: "failed" }));
      }
    }
    return updates;
  }

  private onAssistant(frame: JsonValue): TranscriptItem[] {
    const parsed = AssistantFrameSchema.safeParse(frame);
    if (!parsed.success || parsed.data.parent_tool_use_id) return [];
    const { message, uuid } = parsed.data;
    const msgId = message.id ?? uuid;
    const content = message.content ?? [];
    return content.flatMap((block, index) => {
      if (block.type === "tool_use") return this.mapToolUse(block);
      // Thinking and unknown blocks are not public transcript content.
      if (block.type !== "text" || block.text === undefined || !msgId) return [];
      // With partial messages Claude emits one completed block, not a full message.
      const blockIndex =
        content.length === 1 && msgId === this.streamMsgId
          ? (this.streamBlockIndex ?? index)
          : index;
      return this.upsert({
        ...this.base(`text:${msgId}:${blockIndex}`),
        kind: "assistant_message",
        nativeMessageId: uuid?.slice(0, 256),
        text: block.text,
        streaming: false,
      });
    });
  }

  private onStreamEvent(frame: JsonValue): TranscriptItem[] {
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
          ...this.base(id),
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
        return this.upsert({
          ...this.base(event.content_block.id),
          kind: "tool_call",
          tool: event.content_block.name,
          status: "running",
          input: null,
          output: null,
        });
      }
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

  private mapToolUse(block: WireContentBlock): TranscriptItem[] {
    const id = block.id;
    const name = block.name;
    if (!id || !name) return [];
    const input = block.input;
    if (name === "Bash") {
      return this.upsert({
        ...this.base(id),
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
      return this.upsert({
        ...this.base(id),
        kind: "file_change",
        status: "proposed",
        // Claude reports no diff and does not distinguish create-vs-modify at this layer;
        // "update" is the honest middle ground (documented limitation).
        changes: [{ path: path.data, kind: "update", diff: null }],
      });
    }
    return this.upsert({
      ...this.base(id),
      kind: "tool_call",
      tool: name,
      status: "running",
      input: boundJson(input),
      output: null,
    });
  }

  private mapToolResult(block: WireContentBlock): TranscriptItem[] {
    const prior = block.tool_use_id ? this.items.get(block.tool_use_id) : undefined;
    if (!prior) return [];
    const failed = block.is_error === true;
    const raw = textFromContent(block.content);
    // Claude wraps its own tool failures ("No such tool available", "File does not exist")
    // in <tool_use_error>; the message inside is what the owner should read.
    const unwrapped = failed ? TOOL_USE_ERROR.exec(raw.trim())?.[1]?.trim() : undefined;
    const text = tail(unwrapped ?? raw, COMMAND_OUTPUT_TAIL);
    switch (prior.kind) {
      case "command":
        return this.upsert({
          ...prior,
          status: failed ? "failed" : "completed",
          // Verified on 2.1.296 (fixture bash-exit): a non-zero exit is an error result whose
          // text starts "Exit code N"; any other result is a zero exit.
          exitCode: failed ? Number(EXIT_CODE.exec(raw.trim())?.[1] ?? Number.NaN) || null : 0,
          output: text,
        });
      case "file_change":
        return this.upsert({
          ...prior,
          status: failed ? "failed" : "applied",
        });
      case "tool_call":
        return this.upsert({
          ...prior,
          status: failed ? "failed" : "completed",
          output: text !== "" ? text : boundJsonText(block.content),
        });
      default:
        return [];
    }
  }

  private base(id: string) {
    return {
      id,
      executionId: this.turnId,
      revision: 0,
      createdAt: this.startedAt,
      turn: { turnId: this.turnId },
    };
  }

  private upsert(item: TranscriptItem): TranscriptItem[] {
    const current = this.items.get(item.id);
    const next = TranscriptItemSchema.safeParse({
      ...item,
      revision: (current?.revision ?? -1) + 1,
    });
    if (!next.success) return [];
    this.items.set(item.id, next.data);
    return [next.data];
  }
}

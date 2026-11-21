import { z } from "zod";

import { ExecutionIdSchema } from "./execution";

/**
 * Conversation items are updated in place by ID and revision within a Doable turn.
 * For Claude, executionId is the Doable turn ID.
 */

export const TranscriptItemIdSchema = z.string().min(1).max(200);
export type TranscriptItemId = z.infer<typeof TranscriptItemIdSchema>;

export const TranscriptRoleSchema = z.enum(["user", "assistant"]);
export type TranscriptRole = z.infer<typeof TranscriptRoleSchema>;

export const TranscriptTurnRefSchema = z
  .object({
    /** Doable turn identifier. */
    turnId: z.string().min(1).max(200).nullable(),
  })
  .strict();

const Base = {
  id: TranscriptItemIdSchema,
  executionId: ExecutionIdSchema,
  revision: z.number().int().nonnegative(),
  /** Position in the stored event log; absent on live adapter updates. */
  seq: z.number().int().nonnegative().optional(),
  createdAt: z.iso.datetime(),
  turn: TranscriptTurnRefSchema,
};

export const UserMessageDeliverySchema = z.enum([
  "pending",
  "waiting",
  "unconfirmed",
  "delivered",
  "cancelled",
  "failed",
]);
export type UserMessageDelivery = z.infer<typeof UserMessageDeliverySchema>;

export const UserInputModeSchema = z.enum(["queue", "steer"]);
export type UserInputMode = z.infer<typeof UserInputModeSchema>;

export const UserMessageItemSchema = z
  .object({
    ...Base,
    kind: z.literal("user_message"),
    /** Provider message/entry identity used only for native finished-turn forks. */
    nativeMessageId: z.string().min(1).max(256).optional(),
    text: z.string().max(200_000),
    /** How the message reached the harness: a new turn or a native mid-turn steer. */
    mode: z.enum(["turn", "steer"]),
    /** User's admission-time preference. Absent on older clients and native echoes. */
    inputMode: UserInputModeSchema.optional(),
    delivery: UserMessageDeliverySchema,
  })
  .strict();

export const AssistantMessageItemSchema = z
  .object({
    ...Base,
    kind: z.literal("assistant_message"),
    /** Provider envelope identity, distinct from the rendered message id. */
    nativeMessageId: z.string().min(1).max(256).optional(),
    text: z.string().max(2_000_000),
    streaming: z.boolean(),
  })
  .strict();

export const CommandStatusSchema = z.enum(["running", "completed", "failed", "declined"]);
export type CommandStatus = z.infer<typeof CommandStatusSchema>;

export const CommandItemSchema = z
  .object({
    ...Base,
    kind: z.literal("command"),
    /** Native shell writes can contain entire source files; preserve the command verbatim. */
    command: z.string(),
    /** Harness-reported intent only; omitted on transcripts recorded before activity metadata. */
    activity: z.enum(["read", "search", "list", "command"]).optional(),
    /** Skill loaded by a harness-reported file read; status still describes the attempt. */
    skill: z.string().min(1).max(100).optional(),
    cwd: z.string().max(4000).nullable(),
    status: CommandStatusSchema,
    exitCode: z.number().int().nullable(),
    /** Tail of combined output; the adapter truncates, the reducer never grows it unbounded. */
    output: z.string().max(200_000),
    durationMs: z.number().int().nonnegative().nullable(),
  })
  .strict();

export const FileChangeKindSchema = z.enum(["add", "update", "delete", "rename"]);
export type FileChangeKind = z.infer<typeof FileChangeKindSchema>;

export const FileChangeSchema = z
  .object({
    path: z.string().min(1).max(4000),
    kind: FileChangeKindSchema,
    /** Unified diff for this file when the harness reports one. */
    diff: z.string().max(500_000).nullable(),
  })
  .strict();
export type FileChange = z.infer<typeof FileChangeSchema>;

export const FileChangeItemSchema = z
  .object({
    ...Base,
    kind: z.literal("file_change"),
    status: z.enum(["proposed", "applied", "failed", "declined"]),
    changes: z.array(FileChangeSchema).max(500),
  })
  .strict();

export const ToolCallItemSchema = z
  .object({
    ...Base,
    kind: z.literal("tool_call"),
    tool: z.string().min(1).max(200),
    status: z.enum(["running", "completed", "failed"]),
    /** Harness-native argument/result payloads, stored opaque and size-bounded. */
    input: z.unknown(),
    output: z.unknown(),
  })
  .strict();

export const TranscriptItemSchema = z.discriminatedUnion("kind", [
  UserMessageItemSchema,
  AssistantMessageItemSchema,
  CommandItemSchema,
  FileChangeItemSchema,
  ToolCallItemSchema,
]);
export type TranscriptItem = z.infer<typeof TranscriptItemSchema>;
export type TranscriptItemKind = TranscriptItem["kind"];

export function transcriptItemKey(item: Pick<TranscriptItem, "executionId" | "id">): string {
  return `${item.executionId}:${item.id}`;
}

/** A stored transcript entry: an item at a specific revision, positioned by `seq`. */
export const TranscriptEntrySchema = z
  .object({
    seq: z.number().int().nonnegative(),
    item: TranscriptItemSchema,
  })
  .strict();
export type TranscriptEntry = z.infer<typeof TranscriptEntrySchema>;

/**
 * Apply one entry to a map of items. Idempotent: an older or equal revision for a known id is a
 * no-op, so replaying the log over a live view never regresses state.
 */
export function applyTranscriptEntry(
  items: Map<string, TranscriptItem>,
  entry: TranscriptEntry,
): boolean {
  const key = transcriptItemKey(entry.item);
  const current = items.get(key);
  if (current && current.revision >= entry.item.revision) return false;
  items.set(key, { ...entry.item, seq: current?.seq ?? entry.item.seq ?? entry.seq });
  return true;
}

/** Items in display order: by first-appearance `seq`, which the map preserves via `applyTranscriptEntry`. */
export function orderTranscript(items: ReadonlyMap<string, TranscriptItem>): TranscriptItem[] {
  return [...items.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

import { JsonValueSchema } from "@doable/protocol/contracts";
import { z } from "zod";

/**
 * Read-only subset of Claude Code stream-json, copied from Doable and replayed against
 * the AgentCore spike's Claude Code 2.1.330 recordings. Unknown fields must not break decode.
 */

const S = (max: number) => z.string().max(max);
const ID = z.string().min(1).max(500);

/** Loose envelope: enough to classify a frame before dispatching on `type`. */
export const EnvelopeSchema = z.looseObject({
  type: z.string().min(1).max(100),
});

/** Claude Code reports rejected subscription windows separately from the result. */
export const RateLimitFrameSchema = z.looseObject({
  type: z.literal("rate_limit_event"),
  rate_limit_info: z.looseObject({
    status: z.literal("rejected"),
    resetsAt: z.number().int().nonnegative().max(253402300799).optional(),
  }),
});

// ---- shared bits ----

/** Inner blocks inside a tool_result `content` array (text blocks carry the output text). */
const InnerBlockSchema = z.looseObject({
  type: z.string().max(100),
  text: S(200_000).optional(),
});

/** A single Anthropic content block inside a message. Unknown block types parse loosely. */
const ContentBlockSchema = z.looseObject({
  type: z.string().max(100),
  text: S(200_000).optional(),
  id: ID.optional(),
  name: S(200).optional(),
  input: z.record(z.string(), JsonValueSchema).optional(),
  tool_use_id: ID.optional(),
  content: z.union([S(2_000_000), z.array(InnerBlockSchema).max(200)]).optional(),
  is_error: z.boolean().optional(),
});
export type WireContentBlock = z.infer<typeof ContentBlockSchema>;

const ClaudeUsageSchema = z.looseObject({
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  cache_read_input_tokens: z.number().int().nonnegative().nullable().optional(),
  cache_creation_input_tokens: z.number().int().nonnegative().nullable().optional(),
  output_tokens_details: z
    .looseObject({
      thinking_tokens: z.number().int().nonnegative().optional(),
    })
    .nullable()
    .optional(),
});

const MessageSchema = z.looseObject({
  id: ID.optional(),
  role: z.enum(["user", "assistant"]).optional(),
  model: S(200).optional(),
  stop_reason: S(100).nullable().optional(),
  content: z.array(ContentBlockSchema).max(500).optional(),
  usage: ClaudeUsageSchema.optional().catch(undefined),
});

// ---- conversation frames ----

export const AssistantFrameSchema = z.looseObject({
  type: z.literal("assistant"),
  message: MessageSchema,
  session_id: ID.optional(),
  uuid: ID.optional(),
  parent_tool_use_id: ID.nullable().optional(),
  error: S(20_000).optional(),
  is_api_error_message: z.boolean().optional(),
});

export const UserFrameSchema = z.looseObject({
  type: z.literal("user"),
  message: MessageSchema.extend({
    content: z
      .union([
        S(200_000).transform((text): WireContentBlock[] => [{ type: "text", text }]),
        MessageSchema.shape.content.unwrap(),
      ])
      .optional(),
  }),
  session_id: ID.optional(),
  uuid: ID.optional(),
  parent_tool_use_id: ID.nullable().optional(),
  isReplay: z.boolean().optional(),
  isSynthetic: z.boolean().optional(),
  tool_use_result: JsonValueSchema.optional().catch(undefined),
});

/** Whole-pipeline cumulative counts; unlike result.usage these include native subagents. */
export const ModelUsageSchema = z.looseObject({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadInputTokens: z.number().int().nonnegative(),
  cacheCreationInputTokens: z.number().int().nonnegative(),
  thinkingTokens: z.number().int().nonnegative().optional(),
  contextWindow: z.number().int().positive().optional(),
  canonicalModel: S(200).optional(),
});

export const ResultFrameSchema = z.looseObject({
  type: z.literal("result"),
  subtype: z.string().max(100),
  is_error: z.boolean(),
  num_turns: z.number().int().nonnegative().optional(),
  result: S(2_000_000).nullable().optional(),
  errors: z.array(S(20_000)).max(50).nullable().optional(),
  session_id: ID.optional(),
  uuid: ID.optional(),
  result_index: z.number().int().nonnegative().optional(),
  local_command: S(500).optional(),
  queued_turn_count: z.number().int().nonnegative().optional(),
  usage: ClaudeUsageSchema.optional().catch(undefined),
  modelUsage: z.record(S(200), ModelUsageSchema.partial()).optional().catch(undefined),
  terminal_reason: S(100).optional(),
  api_error_status: z.number().int().nullable().optional(),
  duration_ms: z.number().nonnegative().optional(),
  duration_api_ms: z.number().nonnegative().optional(),
  permission_denials: z.array(z.looseObject({})).max(100).optional(),
});

// ---- partial streaming (--include-partial-messages) ----

const StreamEventInnerSchema = z.looseObject({
  type: z.string().max(100),
  index: z.number().int().nonnegative().optional(),
  message: z.looseObject({ id: ID.optional() }).optional(),
  content_block: z
    .looseObject({
      type: z.string().max(100),
      id: ID.optional(),
      name: S(200).optional(),
    })
    .optional(),
  delta: z
    .looseObject({
      // message_delta carries stop_reason/stop_sequence without a delta.type on 2.1.296.
      type: z.string().max(100).optional(),
      text: S(1_000_000).optional(),
      partial_json: S(1_000_000).optional(),
    })
    .optional(),
});

export const StreamEventFrameSchema = z.looseObject({
  type: z.literal("stream_event"),
  event: StreamEventInnerSchema,
  session_id: ID.optional(),
  uuid: ID.optional(),
  parent_tool_use_id: ID.nullable().optional(),
});

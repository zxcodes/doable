import { expect, test } from "bun:test";

import type { JsonValue } from "@doable/protocol/contracts";
import { TranscriptItemSchema } from "@doable/protocol/transcript";
import { z } from "zod";

import type { ChatTurn } from "./chat";
import type { ThreadSummary } from "./model";
import { raceFrom } from "./new-app-choice";
import { appListEntries, currentStep, laneStatus, racePrompt, turnEditedFiles } from "./race";

const app = (id: string, updatedAt: string, race?: ThreadSummary["race"]): ThreadSummary => ({
  id,
  title: race ? "Bakery pre-order" : `App ${id}`,
  status: "ready",
  updatedAt,
  agent: race?.side ?? "claude",
  race,
});

test("lists an active race once, where its newer side sits, dated by it", () => {
  const raceId = "race-1";
  const entries = appListEntries([
    app("a", "2026-11-22T10:05:00.000Z"),
    app("codex", "2026-11-22T10:04:00.000Z", { id: raceId, side: "codex" }),
    app("b", "2026-11-22T10:03:00.000Z"),
    app("claude", "2026-11-22T10:02:00.000Z", { id: raceId, side: "claude" }),
  ]);
  expect(
    entries.map((entry) => (entry.kind === "race" ? `race:${entry.id}` : entry.thread.id)),
  ).toEqual(["a", "race:race-1", "b"]);
  const race = entries[1];
  expect(race?.kind === "race" && race.updatedAt).toBe("2026-11-22T10:04:00.000Z");
  expect(race?.kind === "race" && race.sides.claude.id).toBe("claude");
});

test("a race missing a side lists the side it has as a plain app", () => {
  const entries = appListEntries([
    app("claude", "2026-11-22T10:02:00.000Z", { id: "race-2", side: "claude" }),
  ]);
  expect(entries).toEqual([{ kind: "app", thread: expect.objectContaining({ id: "claude" }) }]);
});

const turn = (items: ChatTurn["items"], outcome?: ChatTurn["outcome"]): ChatTurn => ({
  id: "1",
  prompt: "Build it",
  startedAt: "2026-11-22T10:00:00.000Z",
  items,
  outcome,
});

const base = {
  executionId: "turn-1",
  revision: 0,
  createdAt: "2026-11-22T10:00:00.000Z",
  turn: { turnId: "1" },
};

test("counts each edited file once across Claude tool calls and Codex file changes", () => {
  const items = [
    {
      ...base,
      id: "t1",
      kind: "tool_call",
      tool: "Edit",
      status: "completed",
      input: { file_path: "src/App.jsx" },
      output: null,
    },
    {
      ...base,
      id: "t2",
      kind: "tool_call",
      tool: "Write",
      status: "completed",
      input: { file_path: "src/App.jsx" },
      output: null,
    },
    {
      ...base,
      id: "t3",
      kind: "tool_call",
      tool: "Read",
      status: "completed",
      input: { file_path: "src/main.jsx" },
      output: null,
    },
    {
      ...base,
      id: "f1",
      kind: "file_change",
      status: "applied",
      changes: [
        { path: "src/Slots.jsx", kind: "add", diff: null },
        { path: "src/App.jsx", kind: "update", diff: null },
      ],
    },
  ];
  expect(turnEditedFiles(turn(z.array(TranscriptItemSchema).parse(items)))).toBe(2);
});

test("a lane reads its newest turn, and the project before the journal has one", () => {
  expect(laneStatus(undefined, { status: "starting" })).toBe("starting");
  expect(laneStatus(turn([]), { status: "ready" })).toBe("working");
  expect(laneStatus(turn([], { status: "failed", text: "x" }), { status: "ready" })).toBe("failed");
});

test("the prompt strip shows the newest prompt and marks a follow-up", () => {
  expect(racePrompt([{ turns: [] }, {}], "Opening")).toEqual({
    prompt: "Opening",
    followUp: false,
  });
  const first = turn([], { status: "ready" });
  const second = { ...turn([]), id: "2", prompt: "Add a gluten-free filter" };
  expect(racePrompt([{ turns: [first] }, { turns: [first, second] }])).toEqual({
    prompt: "Add a gluten-free filter",
    followUp: true,
  });
});

test("choosing both carries the chosen model to its own agent", () => {
  expect(raceFrom({ agent: "codex", model: "gpt-5.5", effort: "high" })).toEqual({
    agent: "both",
    codex: { model: "gpt-5.5", effort: "high" },
  });
  expect(raceFrom(undefined)).toEqual({ agent: "both" });
});

// A tool call as the adapter stores it; `input` is the harness's own arguments.
const toolCall = (id: string, tool: string, input: JsonValue, status = "completed") => ({
  id,
  executionId: "1",
  revision: 0,
  createdAt: "2026-11-22T10:00:00.000Z",
  turn: { turnId: "1" },
  kind: "tool_call",
  tool,
  status,
  input,
  output: null,
});

test("a lane's current step is tool work, never a plan update or a question", () => {
  const items = z.array(TranscriptItemSchema).parse([
    toolCall("read", "Read", { file_path: "/mnt/workspace/chat/app/src/App.tsx" }),
    toolCall("plan", "TodoWrite", { todos: [{ content: "Scaffold", status: "in_progress" }] }),
    toolCall("task", "TaskCreate", { subject: "Scaffold" }, "running"),
    toolCall("ask", "AskUserQuestion", {
      questions: [{ question: "Which style?", options: [] }],
    }),
  ]);
  expect(currentStep(turn(items))?.id).toBe("read");
});

import { afterEach, expect, test } from "bun:test";

import {
  ChatActionError,
  chatActionAnswered,
  openingAnswered,
  owedOpening,
  postChatAction,
  type ChatTurn,
} from "./chat";

const turn = (id: string, prompt: string): ChatTurn => ({
  id,
  prompt,
  startedAt: "2026-11-22T10:00:00.000Z",
  items: [],
  outcome: { status: "ready" },
});
const send = (prompt: string) => ({ action: "send" as const, prompt });
const noTurns: ChatTurn[] = [];
const empty = { turns: noTurns, queued: null };

test("a failed send stays owed whatever runs after it, until the journal records it", () => {
  const failed = { status: "error", variables: send("Add a dark mode"), context: { turns: 1 } };
  const later = [turn("1", "Build a habit tracker"), turn("2", "Make the header blue")];
  expect(chatActionAnswered(failed, { turns: later, queued: null })).toBe(false);
  expect(
    chatActionAnswered(failed, { turns: [...later, turn("3", "Add a dark mode")], queued: null }),
  ).toBe(true);
});

test("a delivered send is owed until it shows as a turn or in the queue", () => {
  const sent = { status: "success", variables: send("Add a dark mode"), context: { turns: 1 } };
  const before = [turn("1", "Build a habit tracker")];
  expect(chatActionAnswered(sent, { turns: before, queued: null })).toBe(false);
  // Replaying from an empty snapshot (returning to the app) does not answer it early.
  expect(chatActionAnswered(sent, empty)).toBe(false);
  expect(chatActionAnswered(sent, { turns: before, queued: "Add a dark mode" })).toBe(true);
  expect(
    chatActionAnswered(sent, { turns: [...before, turn("2", "Add a dark mode")], queued: null }),
  ).toBe(true);
  expect(
    chatActionAnswered(
      { ...sent, status: "pending" },
      { turns: [...before, turn("2", "x")], queued: null },
    ),
  ).toBe(false);
});

test("a finished stop or queue edit owes nothing", () => {
  expect(
    chatActionAnswered(
      { status: "error", variables: { action: "stop" }, context: { turns: 0 } },
      empty,
    ),
  ).toBe(true);
  expect(
    chatActionAnswered(
      { status: "success", variables: { action: "remove" }, context: { turns: 0 } },
      empty,
    ),
  ).toBe(true);
});

test("a first message is answered by the thread's first turn, never while it is delivered", () => {
  const opening = { projectId: "p", submission: { prompt: "Build a habit tracker" } };
  const first = [turn("1", "Build a habit tracker")];
  expect(openingAnswered({ status: "success", variables: opening }, [])).toBe(false);
  expect(openingAnswered({ status: "success", variables: opening }, first)).toBe(true);
  expect(openingAnswered({ status: "pending", variables: opening }, first)).toBe(false);
  // Failed, it stays after other messages ran, until the journal shows it arrived after all.
  expect(
    openingAnswered({ status: "error", variables: opening }, [turn("1", "Something else")]),
  ).toBe(false);
  expect(openingAnswered({ status: "error", variables: opening }, first)).toBe(true);
});

test("a first message this page delivered keeps its bubble until it is a turn", () => {
  const variables = { projectId: "p", submission: { prompt: "Build a habit tracker" } };
  // No page for the app was left yet (`since` 0): delivered, even before this page mounted (a
  // warm sandbox), it shows while the stream connects, until the turn exists.
  const fresh = { status: "success", variables, deliveredAt: 31_000, since: 0 };
  expect(owedOpening(fresh, [])).toBe(fresh);
  expect(owedOpening(fresh, [turn("1", "Build a habit tracker")])).toBeUndefined();
  // Delivered before an earlier page for the app was left: returning replays it, so no bubble.
  const leftAt = 40_000;
  const replayed = { status: "success", variables, deliveredAt: 31_000, since: leftAt };
  expect(owedOpening(replayed, [])).toBeUndefined();
  // Still being delivered, or failed: always shown.
  const pending = { status: "pending", variables, since: leftAt };
  expect(owedOpening(pending, [])).toBe(pending);
  const failed = { status: "error", variables, since: leftAt };
  expect(owedOpening(failed, [turn("1", "Something else")])).toBe(failed);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const answer = (response: Response) => {
  globalThis.fetch = Object.assign(async () => response, { preconnect: realFetch.preconnect });
};
const refusal = (projectId: string) =>
  postChatAction(projectId, send("Add a dark mode")).then(
    () => undefined,
    (error: ChatActionError) => error,
  );

test("a 409 the relay names shows its own words; a bare one is a changed conversation", async () => {
  answer(new Response("Reconnect Codex in Settings", { status: 409 }));
  const codex = await refusal("p");
  expect(codex).toBeInstanceOf(ChatActionError);
  expect(codex).toMatchObject({
    message: "Reconnect Codex in Settings",
    refused: true,
    connect: true,
  });

  answer(
    new Response("Claude refused your token. Reconnect Claude Code in Connections.", {
      status: 409,
    }),
  );
  expect(await refusal("p")).toMatchObject({ refused: true, connect: true });

  answer(new Response("This app was archived.", { status: 409 }));
  expect(await refusal("p")).toMatchObject({ message: "This app was archived.", connect: false });

  answer(new Response(null, { status: 409 }));
  expect(await refusal("p")).toMatchObject({
    message: "The conversation changed. Check the latest state and try again.",
    refused: true,
    connect: false,
  });
});

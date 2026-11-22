import { expect, test } from "bun:test";

import {
  hungAfterMs,
  noteUnanswered,
  retirementOrder,
  rollAction,
  roomPlan,
  runtimeOutdated,
  stopAfterRetire,
  unansweredStopMs,
  type RetireCandidate,
  type ThreadRead,
  type ThreadTask,
} from "./sandbox-admission.server";
import { fargatePhase } from "./sandbox-fargate.server";
import { archivedProjectResponse, readinessResponse } from "./sandbox.server";

test("maps each Fargate task status to the starting phase it stands for", () => {
  expect(fargatePhase(undefined)).toBe("reserving");
  expect(fargatePhase("PROVISIONING")).toBe("reserving");
  expect(fargatePhase("PENDING")).toBe("loading");
  expect(fargatePhase("ACTIVATING")).toBe("loading");
  expect(fargatePhase("RUNNING")).toBe("starting");
});

test("the readiness probe names the phase only while the sandbox is starting", () => {
  const starting = readinessResponse(202, "loading");
  expect(starting.status).toBe(202);
  expect(starting.headers.get("x-doable-phase")).toBe("loading");
  expect(starting.headers.get("cache-control")).toBe("no-store");

  const unknown = readinessResponse(202, null);
  expect(unknown.status).toBe(202);
  expect(unknown.headers.has("x-doable-phase")).toBe(false);

  const ready = readinessResponse(204, "starting");
  expect(ready.status).toBe(204);
  expect(ready.headers.has("x-doable-phase")).toBe(false);
});

const minute = 60_000;
const sandbox = (projectId: string, activity: Partial<RetireCandidate>) => ({
  arn: `arn:aws:ecs:us-west-2:1:task/doable/${projectId}`,
  projectId,
  active: false,
  queued: false,
  empty: false,
  idleMs: 10 * minute,
  viewers: 0,
  ...activity,
});
const order = (candidates: ReturnType<typeof sandbox>[]) =>
  retirementOrder(candidates).map((entry) => entry.projectId);

test("never retires a sandbox with a turn running, a queued prompt or recent use", () => {
  expect(
    order([
      sandbox("turn", { active: true, idleMs: 50 * minute }),
      sandbox("queued", { queued: true, idleMs: 50 * minute, empty: true }),
      sandbox("just-used", { idleMs: 5_000, empty: true }),
    ]),
  ).toEqual([]);
});

test("retires an unclaimed warm sandbox first, then the one idle the longest", () => {
  expect(
    order([
      sandbox("idle-10", { idleMs: 10 * minute }),
      sandbox("turn", { active: true, idleMs: 59 * minute }),
      sandbox("idle-40", { idleMs: 40 * minute }),
      sandbox("warm", { empty: true, idleMs: minute }),
      sandbox("watched-50", { idleMs: 50 * minute, viewers: 1 }),
    ]),
  ).toEqual(["warm", "idle-40", "idle-10", "watched-50"]);
});

test("a just-claimed warm sandbox waiting for its opening message is never retired", () => {
  // createWorkspaceRace claims the warm id for Claude, then Codex's start finds the cap full.
  expect(
    order([
      sandbox("claimed-warm", { empty: true, idleMs: 5 * minute, opening: true }),
      sandbox("unclaimed-warm", { empty: true, idleMs: 2 * minute }),
      sandbox("idle", { idleMs: 20 * minute }),
    ]),
  ).toEqual(["unclaimed-warm", "idle"]);
});

test("a sandbox whose only activity is an open preview ranks with the unwatched", () => {
  // The runtime's idleMs counts chat use only, so a background tab's preview lease leaves it idle.
  expect(
    order([
      sandbox("watched", { idleMs: 50 * minute, viewers: 1 }),
      sandbox("preview-only", { idleMs: 3 * minute }),
      sandbox("warm", { empty: true, idleMs: minute }),
    ]),
  ).toEqual(["warm", "preview-only", "watched"]);
});

const task = (projectId: string, read: ThreadRead, opening = false): ThreadTask => ({
  arn: `arn:aws:ecs:us-west-2:1:task/doable/${projectId}`,
  projectId,
  opening,
  read,
});
const known = (activity: Partial<RetireCandidate>): ThreadRead => ({
  kind: "known",
  activity: { ...sandbox("x", {}), ...activity },
});
const plan = (tasks: ThreadTask[]) =>
  roomPlan(tasks).map((step) => `${step.task.projectId}:${step.action}`);

test("frees a slot from a dead runtime first, then idle sandboxes, then old runtimes, then a hung turn", () => {
  expect(
    plan([
      task(
        "hung",
        known({ active: true, idleMs: hungAfterMs, journalIdleMs: hungAfterMs + minute }),
      ),
      task("old", { kind: "unknown" }),
      task("idle", known({ idleMs: 10 * minute })),
      task("dead", { kind: "unanswered", forMs: unansweredStopMs }),
    ]),
  ).toEqual(["dead:stop", "idle:retire", "old:retire-or-stop", "hung:stop"]);
});

test("never force-stops a sandbox with recent activity", () => {
  expect(
    plan([
      // Silent journal, but the owner used the chat a minute ago.
      task("watched-turn", known({ active: true, idleMs: minute, journalIdleMs: hungAfterMs * 2 })),
      // Quiet chat, but the agent wrote to the journal recently.
      task("busy-turn", known({ active: true, idleMs: hungAfterMs * 2, journalIdleMs: minute })),
      // A runtime from before journalIdleMs: its turn is never treated as hung.
      task("older-turn", known({ active: true, idleMs: hungAfterMs * 2 })),
      // Unanswered for under two minutes: it may be booting or briefly slow.
      task("briefly-down", { kind: "unanswered", forMs: unansweredStopMs - 1000 }),
      // /status timed out (a build on one vCPU), but /ping answered: alive, never stopped.
      task("slow", { kind: "slow" }),
      task("opening-old", { kind: "unknown" }, true),
    ]),
  ).toEqual([]);
});

test("after a release, rolls only a sandbox it could retire now", () => {
  const booted = new Date("2026-11-22T12:00:00Z");
  const before = new Date("2026-11-22T11:00:00Z");
  const after = new Date("2026-11-22T12:05:00Z");
  const current = "1.dkr.ecr.us-west-2.amazonaws.com/doable-chat@sha256:new";
  const old = "1.dkr.ecr.us-west-2.amazonaws.com/doable-chat@sha256:old";
  expect(runtimeOutdated({ image: old, startedAt: before }, current, booted)).toBe(true);
  expect(runtimeOutdated({ image: current, startedAt: before }, current, booted)).toBe(false);
  expect(runtimeOutdated({ startedAt: before }, current, booted)).toBe(false);
  expect(runtimeOutdated({ image: old }, current, booted)).toBe(false);
  // Started after this web booted: another (newer) web owns it.
  expect(runtimeOutdated({ image: old, startedAt: after }, current, booted)).toBe(false);

  expect(rollAction(known({ idleMs: 10 * minute }), false)).toBe("retire-or-stop");
  expect(rollAction(known({ active: true, idleMs: 10 * minute }), false)).toBeNull();
  expect(rollAction(known({ queued: true, idleMs: 10 * minute }), false)).toBeNull();
  expect(rollAction(known({ idleMs: 5_000 }), false)).toBeNull();
  expect(rollAction(known({ empty: true, idleMs: 10 * minute }), true)).toBeNull();
  // An older runtime this web cannot read rolls unless /retire says it is busy.
  expect(rollAction({ kind: "unknown" }, false)).toBe("retire-or-stop");
  expect(rollAction({ kind: "unanswered", forMs: 10 * minute }, false)).toBeNull();
});

test("an archived race side never reaches its sandbox", async () => {
  const send = archivedProjectResponse({ archived: true }, "POST");
  expect(send?.status).toBe(409);
  expect(await send?.text()).toBe("This app was archived.");
  expect(archivedProjectResponse({ archived: true }, "HEAD")?.status).toBe(410);
  expect(archivedProjectResponse({ archived: true }, "GET")?.status).toBe(410);
  expect(archivedProjectResponse({}, "POST")).toBeNull();
});

test("during a rolling web deploy, the old web never rolls a sandbox the new web started", () => {
  const oldWebBooted = new Date("2026-11-22T10:00:00Z");
  const newWebBooted = new Date("2026-11-22T12:00:00Z");
  const oldImage = "doable-chat@sha256:old";
  const newImage = "doable-chat@sha256:new";
  // The new web rolls the sandbox the old web started on the old image.
  const fromOldWeb = { image: oldImage, startedAt: new Date("2026-11-22T11:00:00Z") };
  expect(runtimeOutdated(fromOldWeb, newImage, newWebBooted)).toBe(true);
  // The old web sees the replacement on the new image, started after it booted: left alone.
  const fromNewWeb = { image: newImage, startedAt: new Date("2026-11-22T12:01:00Z") };
  expect(runtimeOutdated(fromNewWeb, oldImage, oldWebBooted)).toBe(false);
});

test("a runtime counts as dead only after failures minutes apart with no answer between", () => {
  const first = noteUnanswered(undefined, 0);
  const second = noteUnanswered(first, 2.5 * minute);
  expect(second.since).toBe(0);
  expect(2.5 * minute - second.since >= unansweredStopMs).toBe(true);
  // A failure long after the last one starts a new streak instead of reaching the threshold.
  expect(noteUnanswered(first, 10 * minute)).toEqual({ since: 10 * minute, last: 10 * minute });
});

test("after a refused retire, stops only a runtime that predates /retire and is not working", () => {
  expect(stopAfterRetire(404, { kind: "unknown", status: "ready" })).toBe(true);
  expect(stopAfterRetire(405, { kind: "unknown" })).toBe(true);
  expect(stopAfterRetire(404, { kind: "unknown", status: "working" })).toBe(false);
  expect(stopAfterRetire(404, known({ idleMs: 10 * minute }))).toBe(true);
  expect(stopAfterRetire(404, known({ active: true, idleMs: 10 * minute }))).toBe(false);
  // A timeout, a busy refusal or a server error never leads to a stop.
  expect(stopAfterRetire(undefined, { kind: "unknown", status: "ready" })).toBe(false);
  expect(stopAfterRetire(409, { kind: "unknown", status: "ready" })).toBe(false);
  expect(stopAfterRetire(503, { kind: "unknown", status: "ready" })).toBe(false);
});

test("within a tier, a sandbox whose preview is in use is retired after unused ones", () => {
  expect(
    order([
      sandbox("preview-now", { idleMs: 40 * minute, previewIdleMs: 20_000 }),
      sandbox("preview-stale", { idleMs: 10 * minute, previewIdleMs: 30 * minute }),
      sandbox("no-preview", { idleMs: 5 * minute, previewIdleMs: null }),
      sandbox("older-runtime", { idleMs: 3 * minute }),
      sandbox("watched", { idleMs: 50 * minute, viewers: 1 }),
    ]),
  ).toEqual(["preview-stale", "no-preview", "older-runtime", "preview-now", "watched"]);
});

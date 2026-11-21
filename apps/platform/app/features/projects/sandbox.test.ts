import { expect, test } from "bun:test";

import { fargatePhase, retirementOrder, type RetireCandidate } from "./sandbox-fargate.server";
import { readinessResponse } from "./sandbox.server";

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
const sandbox = (projectId: string, activity: Partial<RetireCandidate>): RetireCandidate => ({
  arn: `arn:aws:ecs:us-west-2:1:task/doable/${projectId}`,
  projectId,
  active: false,
  queued: false,
  empty: false,
  idleMs: 10 * minute,
  viewers: 0,
  ...activity,
});
const order = (candidates: RetireCandidate[]) =>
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

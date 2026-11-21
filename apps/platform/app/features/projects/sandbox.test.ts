import { expect, test } from "bun:test";

import { fargatePhase } from "./sandbox-fargate.server";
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

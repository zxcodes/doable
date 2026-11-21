import assert from "node:assert/strict";
import { test } from "node:test";

import { retire } from "./retire.mjs";

const idle = { active: false, queued: null, requests: 0 };

async function answer(state) {
  let exited = false;
  const response = retire(state, () => { exited = true; });
  await new Promise((resolve) => setTimeout(resolve, 150));
  return { status: response.status, body: await response.text(), exited };
}

test("refuses to retire while a turn is running and keeps the process", async () => {
  const result = await answer({ ...idle, active: true });
  assert.equal(result.status, 409);
  assert.deepEqual(JSON.parse(result.body), { blocker: "turn" });
  assert.equal(result.exited, false);
});

test("refuses to retire with a queued prompt or a request in flight", async () => {
  const cases = [
    [{ ...idle, queued: "Add a dark mode" }, "queue"],
    [{ ...idle, queued: "" }, "queue"],
    [{ ...idle, requests: 1 }, "request"],
  ];
  const results = await Promise.all(cases.map(([state]) => answer(state)));
  results.forEach((result, item) => {
    assert.equal(result.status, 409);
    assert.deepEqual(JSON.parse(result.body), { blocker: cases[item][1] });
    assert.equal(result.exited, false);
  });
});

test("an idle sandbox answers 202, then exits", async () => {
  const result = await answer(idle);
  assert.equal(result.status, 202);
  assert.equal(result.exited, true);
});

import type { TranscriptItem } from "@doable/protocol/transcript";

import type {
  BuildLog,
  ProjectView,
  Revision,
  RevisionChanges,
  SandboxFiles,
  ThreadSummary,
  TurnView,
} from "@/features/workspace/model";

/**
 * Visual-proof fixtures: the mock's Crumb & Co thread in each content state. Not part of the
 * product build; only fixtures/index.html renders them.
 */
export type ContentState = "published" | "working" | "waking" | "failed" | "empty" | "loading";

// Saturday 28 November 2026, 10:00 in the viewer's zone, so groups and ages match the mock.
export const NOW = new Date(2026, 10, 28, 10, 0).getTime();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const daysAgo = (days: number, hour = 12) =>
  new Date(new Date(NOW).setHours(hour, 0, 0, 0) - days * 24 * 60 * 60_000).toISOString();

const PROJECT_ID = "6f1c2b0e-8a4d-4e2b-9a51-3c7d2e9f4a10";

const otherThreads: ThreadSummary[] = [
  { id: "a1", title: "Chess club ladder", status: "working", updatedAt: ago(0) },
  { id: "a2", title: "Rent split for four flatmates", status: "published", updatedAt: ago(60) },
  { id: "a3", title: "Tide table for Half Moon Bay", status: "failed", updatedAt: ago(180) },
  { id: "b1", title: "Wedding seating planner", status: "published", updatedAt: daysAgo(1, 18) },
  { id: "b2", title: "Brewer's unit converter", status: "published", updatedAt: daysAgo(1, 16) },
  {
    id: "b3",
    title: "Reading log with a yearly goal and monthly chart",
    status: "published",
    updatedAt: daysAgo(1, 14),
  },
  { id: "c1", title: "Five-a-side fixtures", status: "published", updatedAt: daysAgo(3) },
  { id: "c2", title: "Plant watering schedule", status: "published", updatedAt: daysAgo(4) },
  {
    id: "c3",
    title: "Invoice template for a freelancer",
    status: "published",
    updatedAt: daysAgo(5, 15),
  },
  { id: "c4", title: "Pomodoro timer", status: "published", updatedAt: daysAgo(5, 11) },
];

const projectStatus = {
  published: "published",
  loading: "published",
  working: "working",
  waking: "working",
  failed: "failed",
  empty: "published",
} as const;

export function threads(state: ContentState): ThreadSummary[] {
  // The open thread moved just now unless its last revision is the fresh one.
  const fresh = state === "published" || state === "loading" || state === "empty";
  return [
    {
      id: PROJECT_ID,
      title: "Crumb & Co pre-orders",
      status: projectStatus[state],
      updatedAt: ago(fresh ? 2 : 0),
    },
    ...otherThreads,
  ];
}

export const projectId = PROJECT_ID;

export function project(state: ContentState): ProjectView | null {
  if (state === "empty") return null;
  return {
    id: PROJECT_ID,
    title: "Crumb & Co pre-orders",
    status: projectStatus[state],
    repository: "zxcodes/crumb-preorders",
    phase: state === "waking" ? "waking" : undefined,
  };
}

function base(turnId: string, id: string) {
  return {
    id,
    executionId: turnId,
    revision: 0,
    createdAt: ago(5),
    turn: { turnId },
  };
}
function say(turnId: string, id: string, text: string): TranscriptItem {
  return { ...base(turnId, id), kind: "assistant_message", text, streaming: false };
}
function edit(
  turnId: string,
  id: string,
  path: string,
  kind: "add" | "update",
  status: "applied" | "proposed" = "applied",
): TranscriptItem {
  return {
    ...base(turnId, id),
    kind: "file_change",
    status,
    changes: [{ path, kind, diff: null }],
  };
}
function run(turnId: string, id: string, command: string, durationMs: number): TranscriptItem {
  return {
    ...base(turnId, id),
    kind: "command",
    command,
    cwd: null,
    status: "completed",
    exitCode: 0,
    output: "",
    durationMs,
  };
}

const PROMPT =
  "Let people choose a pickup time on Saturday. Half-hour slots from 8 to 12, and show the slot in the order summary.";
const earlier: TurnView = {
  id: "t3",
  prompt: "Close orders on Thursday at 6 pm and show next week's date after that.",
  startedAt: ago(70),
  status: "published",
  items: [
    say(
      "t3",
      "m1",
      "Orders now close on Thursday at 6 pm. After that the page shows the following Saturday and a note saying when ordering reopens.",
    ),
    edit("t3", "e1", "src/OrderForm.jsx", "update"),
    edit("t3", "e2", "src/loaves.js", "update"),
    run("t3", "b1", "vite build", 1600),
  ],
  outcome: {
    kind: "published",
    revision: 3,
    gitSha: "9b1e4d7a0c2f3e5d6b7a8c9d0e1f2a3b4c5d6e7f",
    buildMs: 1600,
    githubCommit: {
      sha: "9b1e4d7a0c2f3e5d6b7a8c9d0e1f2a3b4c5d6e7f",
      url: "https://github.com/zxcodes/crumb-preorders/commit/9b1e4d7",
    },
  },
};

export function turns(state: ContentState): TurnView[] {
  if (state === "empty" || state === "loading") return [];
  const t = "t4";
  const current: TurnView = {
    id: t,
    prompt: PROMPT,
    startedAt: ago(2),
    status: "running",
    items: [],
  };
  if (state === "waking") return [earlier, current];
  if (state === "working")
    return [
      earlier,
      {
        ...current,
        items: [
          say(
            t,
            "m1",
            "Adding a slot picker under the list, then wiring the chosen slot into the summary.",
          ),
          edit(t, "e1", "src/pickup-times.js", "add"),
          edit(t, "e2", "src/OrderForm.jsx", "update"),
          edit(t, "e3", "src/OrderSummary.jsx", "update", "proposed"),
        ],
      },
    ];
  if (state === "failed")
    return [
      earlier,
      {
        ...current,
        status: "failed",
        items: [
          say(
            t,
            "m1",
            "I added the slot picker, but the build stops on an import. I tried one fix and it failed the same way, so revision 3 is still the live one.",
          ),
          edit(t, "e1", "src/pickup-times.js", "add"),
          edit(t, "e2", "src/OrderForm.jsx", "update"),
          edit(t, "e3", "src/OrderSummary.jsx", "update"),
          run(t, "b1", "vite build", 410),
          run(t, "b2", "vite build", 390),
        ],
        outcome: {
          kind: "failed",
          revision: 4,
          attempts: 2,
          error: 'src/OrderForm.jsx:42:18\n"PickupTime" is not exported by src/pickup-times.js',
        },
      },
    ];
  return [
    earlier,
    {
      ...current,
      status: "published",
      items: [
        say(
          t,
          "m1",
          "Customers now choose a half-hour pickup slot between 8:00 and 12:00 before they place the order. The summary shows the slot next to the total, and the order button stays off until one is picked.",
        ),
        edit(t, "e1", "src/pickup-times.js", "add"),
        edit(t, "e2", "src/OrderForm.jsx", "update"),
        edit(t, "e3", "src/OrderSummary.jsx", "update"),
        run(t, "b1", "vite build", 1800),
      ],
      outcome: {
        kind: "published",
        revision: 4,
        gitSha: "3f9c2ab0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6",
        buildMs: 1800,
        githubCommit: {
          sha: "3f9c2ab0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6",
          url: "https://github.com/zxcodes/crumb-preorders/commit/3f9c2ab",
        },
      },
    },
  ];
}

const revision3: Revision = {
  number: 3,
  title: "Close orders on Thursday at 6 pm",
  gitSha: "9b1e4d7a0c2f3e5d6b7a8c9d0e1f2a3b4c5d6e7f",
  createdAt: ago(68),
  previewUrl: "https://d1doable.cloudfront.net/previews/9b1e4d7/index.html",
  buildMs: 1600,
};
const revision4: Revision = {
  number: 4,
  title: "Pickup time slots",
  gitSha: "3f9c2ab0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6",
  createdAt: ago(2),
  previewUrl: "https://d1doable.cloudfront.net/previews/3f9c2ab/index.html",
  buildMs: 1800,
};

export function revisions(state: ContentState): Revision[] {
  if (state === "empty") return [];
  return state === "published" || state === "loading" ? [revision4, revision3] : [revision3];
}

export const files: SandboxFiles = {
  tree: [
    { path: "src", kind: "dir" },
    { path: "src/App.jsx", kind: "file" },
    { path: "src/OrderForm.jsx", kind: "file", change: "M" },
    { path: "src/OrderSummary.jsx", kind: "file", change: "M" },
    { path: "src/loaves.js", kind: "file" },
    { path: "src/pickup-times.js", kind: "file", change: "A" },
    { path: "src/styles.css", kind: "file" },
    { path: "index.html", kind: "file" },
    { path: "package.json", kind: "file" },
    { path: "vite.config.js", kind: "file" },
  ],
  file: {
    path: "src/pickup-times.js",
    githubUrl: "https://github.com/zxcodes/crumb-preorders/blob/3f9c2ab/src/pickup-times.js",
    text: `// Half-hour pickup slots for the Saturday bake.
const OPEN = 8;
const CLOSE = 12;

export const pickupTimes = [];
for (let hour = OPEN; hour < CLOSE; hour += 1) {
  pickupTimes.push(hour + ":00", hour + ":30");
}
`,
  },
};

const orderFormPatch = `diff --git a/src/OrderForm.jsx b/src/OrderForm.jsx
--- a/src/OrderForm.jsx
+++ b/src/OrderForm.jsx
@@ -1,3 +1,4 @@
 import { useState } from "react";
 import { loaves } from "./loaves";
+import { pickupTimes } from "./pickup-times";
 import { OrderSummary } from "./OrderSummary";
@@ -38,4 +39,11 @@
       ))}
     </ul>
-    <OrderSummary items={items} />
+    <fieldset className="slots">
+      <legend>Pickup time</legend>
+      {pickupTimes.map((time) => (
+        <button key={time} aria-pressed={slot === time}
+          onClick={() => setSlot(time)}>{time}</button>
+      ))}
+    </fieldset>
+    <OrderSummary items={items} slot={slot} />
   </form>
`;
const summaryPatch = `diff --git a/src/OrderSummary.jsx b/src/OrderSummary.jsx
--- a/src/OrderSummary.jsx
+++ b/src/OrderSummary.jsx
@@ -1,3 +1,4 @@
-export function OrderSummary({ items }) {
+export function OrderSummary({ items, slot }) {
   const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
+  const note = slot ? \`, pickup at \${slot}\` : "";
   return (
`;
const pickupPatch = `diff --git a/src/pickup-times.js b/src/pickup-times.js
new file mode 100644
--- /dev/null
+++ b/src/pickup-times.js
@@ -0,0 +1,8 @@
+// Half-hour pickup slots for the Saturday bake.
+const OPEN = 8;
+const CLOSE = 12;
+
+export const pickupTimes = [];
+for (let hour = OPEN; hour < CLOSE; hour += 1) {
+  pickupTimes.push(hour + ":00", hour + ":30");
+}
`;

export function changes(state: ContentState): RevisionChanges {
  return {
    revision: 4,
    base: 3,
    published: state !== "failed",
    files: [
      { path: "src/OrderForm.jsx", added: 24, removed: 3, patch: orderFormPatch },
      { path: "src/OrderSummary.jsx", added: 6, removed: 1, patch: summaryPatch },
      { path: "src/pickup-times.js", added: 14, removed: 0, patch: pickupPatch },
    ],
  };
}

const install = [{ text: "$ npm install" }, { text: "up to date in 0.6 s" }];
const viteStart = [{ text: "$ vite build" }, { text: "vite v7.3.8 building for production" }];
const importError = [
  { text: 'src/OrderForm.jsx (42:18): "PickupTime" is not exported by', tone: "error" },
  { text: "src/pickup-times.js, imported by src/OrderForm.jsx", tone: "error" },
] as const;

export function log(state: ContentState): BuildLog {
  if (state === "failed")
    return {
      revision: 4,
      ok: false,
      lines: [
        ...install,
        ...viteStart,
        ...importError,
        { text: "Build failed in 0.41 s", tone: "error" },
        { text: "" },
        { text: "Sent the error back to the agent (attempt 2 of 2)" },
        { text: "$ vite build" },
        ...importError,
        { text: "Build failed in 0.39 s", tone: "error" },
      ],
    };
  return {
    revision: 4,
    ok: true,
    lines: [
      ...install,
      ...viteStart,
      { text: "34 modules transformed" },
      { text: "dist/index.html                  0.46 kB" },
      { text: "dist/assets/index-C4k2Jq9d.css   6.12 kB" },
      { text: "dist/assets/index-B8xTn0aP.js  201.37 kB" },
      { text: "Built in 1.82 s", tone: "success" },
      { text: "Uploaded 3 files to the preview" },
      { text: "Pushed 3f9c2ab to zxcodes/crumb-preorders" },
    ],
  };
}

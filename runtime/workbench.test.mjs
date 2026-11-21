import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { captureTree, inspectProject, listProjectTree, readTerminalTail, turnChanges } from "./workbench.mjs";

test(
  "workbench bounds reads and reports changes from a dirty pre-turn baseline",
  { skip: process.platform !== "linux" },
  async () => {
    const scratch = resolve(".amp/in");
    await mkdir(scratch, { recursive: true });
    const dir = await mkdtemp(`${scratch}/workbench-test-`);
    const root = `${dir}/app`;
    const runGit = (options, args) => promisify(execFile)("git", args, { cwd: root, ...options });
    try {
      await mkdir(root);
      await runGit({}, ["init", "-q"]);
      await writeFile(`${root}/deleted`, "old\nsource\n");
      await writeFile(`${root}/modified`, "old\n");
      await runGit({}, ["add", "deleted", "modified"]);
      await writeFile(`${root}/modified`, "old\ndirty baseline\n");
      await writeFile(`${root}/.env`, "dummy secret");
      await writeFile(`${dir}/outside`, "outside data");
      await symlink(dir, `${root}/link`);
      await writeFile(`${root}/binary`, Buffer.from([0, 1]));
      const list = await inspectProject(root, "list", "");
      assert.deepEqual(
        list.entries.map((entry) => entry.path),
        ["binary", "deleted", "modified"],
      );
      assert.equal(
        (await inspectProject(root, "read", "modified")).content,
        "old\ndirty baseline\n",
      );
      await Promise.all(
        [".env", ".git/config", "link/outside", "/etc/passwd", "../outside", "binary"].map((path) =>
          assert.rejects(inspectProject(root, "read", path), /Project path unavailable/u),
        ),
      );
      await mkdir(`${root}/src`);
      await writeFile(`${root}/src/App.jsx`, "export default App;");
      await symlink(`${dir}/outside`, `${root}/src/link`);
      const tree = await listProjectTree(root);
      assert.deepEqual(tree.entries.filter((entry) => entry.path.startsWith("src")), [
        { path: "src", kind: "directory" },
        { path: "src/App.jsx", kind: "file" },
      ]);
      const before = await captureTree(runGit, root, dir, process.env);
      await rm(`${root}/deleted`);
      await writeFile(`${root}/modified`, "old\ndirty baseline\nnew\n");
      await writeFile(`${root}/added`, "new file\n");
      await writeFile(`${root}/huge`, "long line\n".repeat(14000));
      await assert.rejects(inspectProject(root, "read", "huge"), /Project path unavailable/u);
      const after = await captureTree(runGit, root, dir, process.env);
      const changes = await turnChanges(runGit, before, after);
      assert.deepEqual(
        changes.files.map(({ path, status, additions, deletions }) => [
          path,
          status,
          additions,
          deletions,
        ]),
        [
          ["added", "A", 1, 0],
          ["deleted", "D", 0, 2],
          ["huge", "A", 14000, 0],
          ["modified", "M", 1, 0],
        ],
      );
      assert.match(changes.files[3].patch, /\n\+new\n/u);
      assert.doesNotMatch(changes.files[3].patch, /\n\+dirty baseline/u);
      assert.equal(changes.files[2].patch, null);
      assert.equal(changes.truncated, true);
      assert.equal((await runGit({}, ["ls-files"])).stdout, "deleted\nmodified\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("terminal inspection returns a bounded tail and never follows a log symlink", async () => {
  const scratch = resolve(".amp/in");
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(`${scratch}/terminal-test-`);
  const log = `${dir}/preview.log`;
  try {
    assert.deepEqual(await readTerminalTail(log), { output: "", truncated: false });
    const tail = "background output\n";
    await writeFile(log, "x".repeat(64 * 1024) + tail);
    assert.deepEqual(await readTerminalTail(log), {
      output: "x".repeat(64 * 1024 - tail.length) + tail,
      truncated: true,
    });
    await symlink(log, `${dir}/link`);
    await assert.rejects(readTerminalTail(`${dir}/link`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

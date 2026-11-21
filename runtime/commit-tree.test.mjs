import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { exportCommitTree } from "./commit-tree.mjs";

test("exports exact committed blobs, including binary, executable and empty trees", async () => {
  mkdirSync(".amp/in", { recursive: true });
  const cwd = mkdtempSync(".amp/in/runtime-tree-test-");
  const git = (...args) => ({ stdout: execFileSync("git", args, { cwd }) });
  const commit = () => {
    git("add", "--all");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "--allow-empty",
      "-qm",
      "test",
    );
    return git("rev-parse", "HEAD").stdout.toString().trim();
  };
  try {
    git("init", "--quiet", "--object-format=sha1");
    const empty = await exportCommitTree(git, commit());
    assert.equal(empty.gitTreeSha, "4b825dc642cb6eb9a060e54bf8d69288fbee4904");
    assert.deepEqual(JSON.parse(empty.body), { files: [] });

    mkdirSync(join(cwd, "bin"));
    writeFileSync(join(cwd, "bin/start"), "#!\n", { mode: 0o755 });
    writeFileSync(join(cwd, "data.bin"), Buffer.from([0, 255, 7]));
    const original = commit();
    writeFileSync(join(cwd, "data.bin"), "different");
    writeFileSync(join(cwd, "untracked"), "ignore");
    const tree = await exportCommitTree(git, original);
    assert.equal(
      tree.gitTreeSha,
      git("show", "-s", "--format=%T", original).stdout.toString().trim(),
    );
    assert.deepEqual(JSON.parse(tree.body), {
      files: [
        { path: "bin/start", mode: "100755", contentBase64: "IyEK" },
        { path: "data.bin", mode: "100644", contentBase64: "AP8H" },
      ],
    });

    writeFileSync(join(cwd, "oversize"), Buffer.alloc(19 * 1024 * 1024));
    await assert.rejects(exportCommitTree(git, commit()), /exceeds 25 MiB/u);
    rmSync(join(cwd, "oversize"));
    symlinkSync("data.bin", join(cwd, "link"));
    await assert.rejects(exportCommitTree(git, commit()), /unsupported file mode/u);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

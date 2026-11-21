import { constants } from "node:fs";
import { mkdtemp, open, opendir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

const maxText = 128 * 1024;
const maxEntries = 200;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const blocked =
  /^(?:\.(?:git|aws|ssh|claude|npmrc|env(?:\..*)?|dev\.vars(?:\..*)?)|node_modules|dist|secrets?|credentials(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?)$|\.(?:pem|key|p12|pfx|keystore)$/iu;

function visible(path) {
  return (
    Buffer.byteLength(JSON.stringify(path)) <= 1024 &&
    !/[\\:\p{Cc}\uFFFD]/u.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== ".." && !blocked.test(part))
  );
}

// Hold each directory open while resolving its child: O_NOFOLLOW on a whole path
// protects only its last component. The runtime image is Linux with procfs.
async function atPath(path, remaining, directory, use) {
  const isDirectory = remaining.length > 0 || directory;
  const fd = await open(
    path,
    constants.O_RDONLY |
      constants.O_NOFOLLOW |
      constants.O_NONBLOCK |
      (isDirectory ? constants.O_DIRECTORY : 0),
  );
  try {
    const pinned = `/proc/self/fd/${fd.fd}`;
    return remaining.length
      ? await atPath(`${pinned}/${remaining[0]}`, remaining.slice(1), directory, use)
      : await use(fd, pinned);
  } finally {
    await fd.close();
  }
}

export async function inspectProject(root, op, path) {
  if (process.platform !== "linux" || (path === "" ? op !== "list" : !visible(path))) {
    throw new Error("Project path unavailable");
  }
  const directory = op === "list";
  try {
    return await atPath(root, path ? path.split("/") : [], directory, async (fd, pinned) => {
      if (directory) {
        const entries = [];
        let scanned = 0;
        let truncated = false;
        for await (const entry of await opendir(pinned)) {
          if (++scanned > 4000) {
            truncated = true;
            break;
          }
          const child = path ? `${path}/${entry.name}` : entry.name;
          if (!visible(child) || !(entry.isDirectory() || entry.isFile())) continue;
          if (entries.length === maxEntries) {
            truncated = true;
            break;
          }
          entries.push({ path: child, kind: entry.isDirectory() ? "directory" : "file" });
        }
        entries.sort((a, b) => a.path.localeCompare(b.path, "en"));
        return { path, entries, truncated };
      }
      const stat = await fd.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxText) throw new Error();
      const buffer = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await fd.read({ buffer, position: 0 });
      if (bytesRead !== stat.size) throw new Error();
      const content = utf8.decode(buffer.subarray(0, bytesRead));
      if (
        /[^\P{Cc}\t\r\n]/u.test(content) ||
        Buffer.byteLength(JSON.stringify(content)) > 240 * 1024
      )
        throw new Error();
      return { path, content, bytes: bytesRead };
    });
  } catch {
    throw new Error("Project path unavailable");
  }
}

export async function listProjectTree(root) {
  const entries = [];
  const pending = [""];
  let truncated = false;
  let scanned = 0;
  async function scan() {
    if (!pending.length || scanned >= 50 || entries.length >= 1000) return;
    const batch = pending.splice(0, 4);
    scanned += batch.length;
    const directories = await Promise.all(
      batch.map((path) => inspectProject(root, "list", path).catch((error) => {
        if (!path) throw error;
        return { entries: [], truncated: true };
      })),
    );
    for (const directory of directories) {
      const shown = directory.entries.slice(0, 1000 - entries.length);
      truncated ||= directory.truncated || shown.length !== directory.entries.length;
      for (const entry of shown) {
        entries.push(entry);
        if (entry.kind === "directory") pending.push(entry.path);
      }
    }
    await scan();
  }
  await scan();
  return { entries, truncated: truncated || pending.length > 0 };
}

export async function readTerminalTail(path) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
  if (!fd) return { output: "", truncated: false };
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Terminal output unavailable");
    const size = Math.min(stat.size, 64 * 1024);
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await fd.read({ buffer, position: stat.size - size });
    return { output: buffer.subarray(0, bytesRead).toString("utf8"), truncated: stat.size > size };
  } finally {
    await fd.close();
  }
}

export async function captureTree(runGit, root, scratch, env) {
  const dir = await mkdtemp(join(scratch, "workbench-"));
  const options = { env: { ...env, GIT_INDEX_FILE: join(dir, "index") }, maxBuffer: 512 * 1024 };
  try {
    const { stdout } = await runGit({}, [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
    ]);
    const candidates = [...new Set(stdout.split("\0").filter(visible))];
    if (candidates.length > 2000 || Buffer.byteLength(candidates.join("\0")) > 100000) {
      throw new Error("Project exceeds change capture limits");
    }
    const paths = (
      await Readable.from(candidates)
        .map(
          async (path) =>
            atPath(root, path.split("/"), false, async (fd) => {
              const stat = await fd.stat();
              return stat.isFile() && stat.nlink === 1 ? path : "";
            }).catch(() => ""),
          { concurrency: 4 },
        )
        .toArray()
    ).filter(Boolean);
    // Keep the edit's index untouched. A fresh index captures both untracked
    // files and the dirty state left by an earlier failed turn.
    if (paths.length)
      await runGit(options, ["--literal-pathspecs", "add", "--force", "--", ...paths]);
    return (await runGit(options, ["write-tree"])).stdout.trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function turnChanges(runGit, before, after) {
  const diff = [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--no-color",
    "--no-relative",
  ];
  const { stdout } = await runGit({}, [...diff, "--raw", "-z", before, after]);
  const records = stdout.split("\0");
  const changed = [];
  for (let i = 0; i + 1 < records.length; i += 2) {
    const [from, to, , , status] = records[i].slice(1).split(" ");
    const path = records[i + 1];
    if (
      ![from, to].every((mode) => ["000000", "100644", "100755"].includes(mode)) ||
      !visible(path)
    )
      continue;
    changed.push({ path, status });
  }
  const entries = await Readable.from(changed.slice(0, 40))
    .map(
      async ({ path, status }) => {
        const args = [before, after, "--", path];
        const { stdout: stats } = await runGit({}, [
          "--literal-pathspecs",
          ...diff,
          "--numstat",
          "-z",
          ...args,
        ]);
        const [add, del] = stats.split("\t", 2);
        const patch = await runGit({ maxBuffer: 16 * 1024 }, [
          "--literal-pathspecs",
          ...diff,
          "--patch",
          ...args,
        ]).then(
          (result) => result.stdout,
          () => null,
        );
        return {
          path,
          status,
          additions: add === "-" || !add ? null : Number(add),
          deletions: del === "-" || !del ? null : Number(del),
          patch,
          truncated: patch === null,
        };
      },
      { concurrency: 4 },
    )
    .toArray();
  let bytes = 0;
  for (const entry of entries) {
    const length = Buffer.byteLength(JSON.stringify(entry));
    if (bytes + length > 170 * 1024) {
      entry.patch = null;
      entry.truncated = true;
    } else {
      bytes += length;
    }
  }
  return {
    files: entries,
    truncated: changed.length > entries.length || entries.some((entry) => entry.truncated),
  };
}

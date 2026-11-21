import { Readable } from "node:stream";

const maxFiles = 2000;
const maxBytes = 25 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export async function exportCommitTree(git, commitSha) {
  const gitTreeSha = (await git("rev-parse", `${commitSha}^{tree}`)).stdout.toString().trim();
  const listing = utf8.decode((await git("ls-tree", "--full-tree", "-rlz", gitTreeSha)).stdout);
  const entries = listing ? listing.slice(0, -1).split("\0") : [];
  if (entries.length > maxFiles) throw new Error("Committed tree exceeds 2,000 files");

  let bytes = Buffer.byteLength('{"files":[]}');
  const blobs = entries.map((entry, index) => {
    const tab = entry.indexOf("\t");
    const [mode, type, oid, size] = entry.slice(0, tab).trim().split(/\s+/u);
    const path = entry.slice(tab + 1);
    const components = path.split("/");
    if (type !== "blob" || (mode !== "100644" && mode !== "100755")) {
      throw new Error("Committed tree contains an unsupported file mode");
    }
    if (
      Buffer.byteLength(path) > 1024 ||
      path.includes("\\") ||
      /\p{Cc}/u.test(path) ||
      components.some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          part.toLowerCase() === ".git" ||
          Buffer.byteLength(part) > 255,
      )
    ) {
      throw new Error("Committed tree contains an unsupported path");
    }
    const header = `{"path":${JSON.stringify(path)},"mode":"${mode}","contentBase64":"`;
    bytes += Buffer.byteLength(header) + 2 + Number(index > 0) + 4 * Math.ceil(Number(size) / 3);
    if (bytes > maxBytes) throw new Error("Committed tree exceeds 25 MiB");
    return { header, oid };
  });
  const parts = await Readable.from(blobs)
    .map(
      async ({ header, oid }) => {
        const { stdout } = await git("cat-file", "blob", oid);
        return `${header}${stdout.toString("base64")}"}`;
      },
      { concurrency: 4 },
    )
    .toArray();
  return { gitTreeSha, body: `{"files":[${parts.join(",")}]}` };
}

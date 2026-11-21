// Oxlint has no switch to ignore inline directives, and a disable comment can silence the
// `doable-design/no-lint-suppression` rule that reports it. This check cannot be silenced.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const SUPPRESSION = /\b(?:oxlint|eslint)-(?:disable|enable)\b/u;
const IGNORED = [/^spikes\//u, /\/generated\//u, /routeTree\.gen\.ts$/u];

const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
});
if (listed.status !== 0) throw new Error(listed.stderr);

const findings = listed.stdout
  .split("\n")
  .filter(
    (path) =>
      /\.(?:[cm]?[jt]sx?)$/u.test(path) &&
      !IGNORED.some((rule) => rule.test(path)) &&
      // A file deleted in the working tree is still listed by --cached.
      existsSync(path),
  )
  .flatMap((path) =>
    readFileSync(path, "utf8")
      .split("\n")
      .flatMap((line, index) => (SUPPRESSION.test(line) ? [`${path}:${index + 1}`] : [])),
  );

if (findings.length) {
  console.error(
    `Lint suppressions are not allowed. Fix the code, or change the rule in oxlint.config.ts:\n${findings.join("\n")}`,
  );
  process.exit(1);
}

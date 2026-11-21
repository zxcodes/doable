import { expect, spyOn, test } from "bun:test";
import { Readable } from "node:stream";

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { handleAuth, readSession } from "@/features/auth/auth.server";

import { createPublicRepository, publishExportedTurn } from "./publish.server";

const origin = "https://doable.example.test";
const fixtureToken = "gho_only_a_synthetic_fixture_token";
const projectId = "889901e1-da1e-4cc8-a583-ad9de28c9690";
const turnId = "571c96f7-d553-4705-890e-29d4793ffb06";
const revisionId = "fffb4d7a-194e-464a-b3c4-1ede08c7518f";
const name = `drafting-table-${projectId}`;
const accountId = 19832;
const initial = "1".repeat(40);
const gitTreeSha = "2".repeat(40);
const commit = "3".repeat(40);
const binary = "AP8Q";
const blob = "4".repeat(40);
const runtimeSha = "5".repeat(40);
const exportKey = `commits/${projectId}/${revisionId}/${runtimeSha}.json`;
const repoPath = `/repos/example/${name}`;

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .filter((value) => !value.includes("Max-Age=0"))
    .map((value) => value.split(";")[0])
    .join("; ");
}

test("GitHub OAuth isolates credentials and a completed turn replaces the full tree once", async () => {
  const env = {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    GITHUB_CLIENT_ID: "fixture-client-id",
    GITHUB_CLIENT_SECRET: "fixture-client-secret",
    DOABLE_EXPORT_BUCKET: "doable-fixture-export-bucket",
    DOABLE_GITHUB_ALLOWLIST: `${accountId}, ${accountId + 1}`,
  };
  const previous = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);

  let reportedId = accountId;
  let head = initial;
  let reportedTree = initial;
  let createdCommits = 0;
  let exportReads = 0;
  const validBytes = Buffer.from(
    JSON.stringify({
      files: [
        { path: "bin/start", mode: "100755", contentBase64: "IyEvYmluL3NoCg==" },
        { path: "src/data.bin", mode: "100644", contentBase64: binary },
      ],
    }),
  );
  let oversized: Readable | undefined;
  const s3 = spyOn(S3Client.prototype, "send").mockImplementation(async (command) => {
    if (!(command instanceof GetObjectCommand)) throw new Error("Unexpected S3 command");
    expect({ ...command.input }).toMatchObject({
      Bucket: env.DOABLE_EXPORT_BUCKET,
      Key: exportKey,
      ExpectedBucketOwner: "280545917044",
    });
    exportReads += 1;
    return { Body: oversized ?? Readable.from([validBytes]) };
  });
  const repo = {
    name,
    owner: { id: accountId, login: "example" },
    private: false,
    default_branch: "main",
  };
  async function github(input: RequestInfo | URL, init?: RequestInit) {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.href === "https://github.com/login/oauth/access_token") {
      expect(await request.text()).toContain("code_verifier=");
      return Response.json({
        access_token: fixtureToken,
        scope: "read:user,user:email,public_repo",
        token_type: "bearer",
      });
    }

    expect(url.origin).toBe("https://api.github.com");
    expect(request.headers.get("Authorization")).toBe(`Bearer ${fixtureToken}`);
    if (url.pathname === "/user") {
      return Response.json({ ...repo.owner, id: reportedId, email: "person@example.test" });
    }
    if (url.pathname === "/user/emails") {
      return Response.json([{ email: "person@example.test", verified: true, primary: true }]);
    }
    if (url.pathname === "/user/repos") {
      expect(await request.json()).toEqual({ name, private: false, auto_init: true });
      return Response.json(repo, { status: 201 });
    }
    if (url.pathname === repoPath) return Response.json(repo);
    if (url.pathname === `${repoPath}/git/blobs`) {
      expect(await request.json()).toEqual({ content: binary, encoding: "base64" });
      return Response.json({ sha: blob });
    }
    if (url.pathname === `${repoPath}/git/trees`) {
      expect(await request.json()).toEqual({
        tree: [
          { path: "bin/start", type: "blob", mode: "100755", content: "#!/bin/sh\n" },
          { path: "src/data.bin", type: "blob", mode: "100644", sha: blob },
        ],
      });
      return Response.json({ sha: reportedTree });
    }
    if (url.pathname === `${repoPath}/git/commits`) {
      expect(await request.json()).toEqual({
        message: `Doable turn ${turnId}`,
        tree: gitTreeSha,
        parents: [initial],
      });
      createdCommits += 1;
      return Response.json({ sha: commit });
    }
    if (url.pathname === `${repoPath}/git/commits/${head}`) {
      return Response.json({
        message: head === commit ? `Doable turn ${turnId}` : "Initial commit",
        tree: { sha: head === commit ? gitTreeSha : initial },
      });
    }
    if (url.pathname === `${repoPath}/git/refs/heads/main`) {
      if (request.method === "PATCH") {
        expect(await request.json()).toEqual({ sha: commit, force: false });
        head = commit;
      }
      return Response.json({ object: { sha: head } });
    }
    throw new Error(`Unexpected GitHub endpoint: ${url.pathname}`);
  }
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(github, { preconnect: fetch.preconnect }),
  );

  try {
    const signIn = (body: string) =>
      handleAuth(
        new Request(`${origin}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body,
        }),
      );
    const social = { provider: "github", callbackURL: "/" };
    expect((await signIn(JSON.stringify({ ...social, scopes: ["repo"] }))).status).toBe(400);
    const start = await signIn(JSON.stringify(social));
    expect(start.status).toBe(200);
    const redirect = start.headers.get("location");
    if (!redirect) throw new Error("No GitHub authorization redirect");
    const authorize = new URL(redirect);
    expect(new Set(authorize.searchParams.get("scope")?.split(" "))).toEqual(
      new Set(["read:user", "user:email", "public_repo"]),
    );
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");

    const completed = await handleAuth(
      new Request(
        `${origin}/api/auth/callback/github?code=fixture&state=${authorize.searchParams.get("state")}`,
        { headers: { Cookie: cookies(start) } },
      ),
    );
    expect(completed.headers.get("location")).toBe("/");
    expect(completed.headers.get("cache-control")).toBe("no-store");
    expect(completed.headers.getSetCookie().join(";")).not.toContain(fixtureToken);
    const account = completed.headers
      .getSetCookie()
      .find((value) => value.startsWith("__Secure-better-auth.account_data="));
    expect(account).toMatch(/^__Secure-better-auth\.account_data=[^;.]+\.(?:[^;.]*\.){3}[^;.]+;/);
    expect(account).toContain("HttpOnly");
    expect(account).toContain("Secure");
    expect(account).toContain("SameSite=Lax");

    const headers = new Headers({ Cookie: cookies(completed) });
    expect(await readSession(headers)).toMatchObject({ ownerId: `${accountId}`, enabled: true });
    for (const blocked of ["", `${accountId + 1}`, `${accountId},not-an-id`]) {
      process.env.DOABLE_GITHUB_ALLOWLIST = blocked;
      expect(await readSession(headers)).toMatchObject({ ownerId: `${accountId}`, enabled: false });
    }
    delete process.env.DOABLE_GITHUB_ALLOWLIST;
    expect((await readSession(headers))?.enabled).toBe(false);
    process.env.DOABLE_GITHUB_ALLOWLIST = env.DOABLE_GITHUB_ALLOWLIST;
    expect(
      (
        await handleAuth(
          new Request(`${origin}/api/auth/get-access-token`, { headers, method: "POST" }),
        )
      ).status,
    ).toBe(404);

    reportedId = accountId + 1;
    expect(
      await createPublicRepository(headers, { projectId, title: "Drafting Table" }).catch(
        (error: Error) => error.message,
      ),
    ).toBe("GitHub account does not match your session");
    reportedId = accountId;
    const repository = await createPublicRepository(headers, {
      projectId,
      title: "Drafting Table",
    });
    expect(repository).toBe(`example/${name}`);

    const source = {
      project: { repository, ownerId: `${accountId}`, id: projectId },
      turnId,
      revision: { revisionId, gitSha: runtimeSha, gitTreeSha, exportKey },
    };
    expect(
      await publishExportedTurn(headers, {
        ...source,
        revision: {
          ...source.revision,
          exportKey: `commits/${turnId}/${revisionId}/${runtimeSha}.json`,
        },
      }).catch((error: Error) => error.message),
    ).toBe("Runtime export key does not match the turn");
    expect(
      await publishExportedTurn(headers, {
        ...source,
        project: { ...source.project, repository: "example/not-a-doable-project" },
      }).catch((error: Error) => error.message),
    ).toBe("GitHub repository does not match the project");
    expect(
      await publishExportedTurn(headers, {
        ...source,
        project: { ...source.project, ownerId: `${accountId + 1}` },
      }).catch((error: Error) => error.message),
    ).toBe("GitHub repository does not belong to your account");
    expect(exportReads).toBe(0);

    oversized = Readable.from([Buffer.alloc(25 * 1024 * 1024), Buffer.of(32)]);
    expect(await publishExportedTurn(headers, source).catch((error: Error) => error.message)).toBe(
      "Runtime export exceeds 25 MiB",
    );
    expect(oversized.destroyed).toBe(true);
    oversized = undefined;
    expect(await publishExportedTurn(headers, source).catch((error: Error) => error.message)).toBe(
      "GitHub tree does not match the runtime commit",
    );
    expect(head).toBe(initial);
    expect(createdCommits).toBe(0);
    reportedTree = gitTreeSha;
    expect(await publishExportedTurn(headers, source)).toEqual({
      sha: commit,
      url: `https://github.com/${repository}/commit/${commit}`,
    });
    expect((await publishExportedTurn(headers, source)).sha).toBe(commit);
    expect(createdCommits).toBe(1);
  } finally {
    s3.mockRestore();
    fetchMock.mockRestore();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

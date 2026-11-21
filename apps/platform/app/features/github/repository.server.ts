import { z } from "zod";

const repositoryInfo = z.object({
  full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/u),
  private: z.literal(false),
  owner: z.object({ id: z.number() }),
  default_branch: z.string(),
});
const branchInfo = z.object({ commit: z.object({ sha: z.string() }) });

async function github(path: string, token: string | undefined) {
  const headers = new Headers({ accept: "application/vnd.github+json" });
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(new URL(path, "https://api.github.com"), {
    headers,
    signal: AbortSignal.timeout(4000),
    redirect: "error",
  });
  if (response.ok) {
    const data: unknown = await response.json();
    return data;
  }
  await response.body?.cancel();
  return null;
}

export async function verifyGitHubRepository(
  ownerId: string,
  repository: string,
  head: string,
  token: string | undefined,
) {
  try {
    if (!/^[a-z0-9-]+\/(?!\.{1,2}$)[\w.-]+$/iu.test(repository)) return null;
    const path = `/repos/${repository.split("/").map(encodeURIComponent).join("/")}`;
    const repo = repositoryInfo.parse(await github(path, token));
    if (String(repo.owner.id) !== ownerId) return null;
    const branch = branchInfo.parse(
      await github(`${path}/branches/${encodeURIComponent(repo.default_branch)}`, token),
    );
    return branch.commit.sha === head ? { repository: repo.full_name, repositorySha: head } : null;
  } catch {
    return null;
  }
}

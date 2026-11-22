import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

/** ChatGPT's device page; the server's device sign-in names the same page. */
export const CODEX_CHATGPT_VERIFICATION_URI = "https://auth.openai.com/codex/device";

// `provided` marks the read-only reviewer status, never access to an owner's connection.
const connectionSchema = z.object({ connected: z.boolean(), provided: z.boolean().optional() });
const challengeSchema = z.object({
  userCode: z.string().min(4).max(32),
  expiresAt: z.iso.datetime(),
  pollIntervalMs: z.number().int().min(1_000).max(60_000),
  verificationUri: z.url(),
});
const pollSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("pending"),
    pollIntervalMs: z.number().int().min(1_000).max(60_000),
  }),
  z.object({ status: z.literal("completed") }),
  z.object({ status: z.literal("expired") }),
  z.object({ status: z.literal("denied") }),
]);
const errorSchema = z.object({ error: z.string().max(200) });

type Challenge = z.infer<typeof challengeSchema>;
type Poll = z.infer<typeof pollSchema>;

export const codexConnectionQueryOptions = () =>
  queryOptions({
    queryKey: ["codex-connection"],
    queryFn: async () => {
      const response = await fetch("/api/codex", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load connections.");
      return connectionSchema.parse(await response.json());
    },
    staleTime: 15_000,
  });

async function codexAction(action: "start" | "poll" | "disconnect", fallback: string) {
  const response = await fetch("/api/codex", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action }),
  });
  if (!response.ok) {
    const failure = errorSchema.safeParse(await response.json().catch(() => null));
    throw new Error(failure.data?.error ?? fallback);
  }
  return response.json();
}

function codexPollQueryKey(attemptId: string | undefined) {
  return ["codex-connection", "login", attemptId ?? "idle"] as const;
}

/**
 * Next poll delay: terminal statuses and the challenge's own expiry stop the
 * schedule; a failed poll keeps the last pending data and retries on the provider interval.
 */
function codexPollInterval(poll: Poll | undefined, challenge: Challenge | undefined) {
  if (poll && poll.status !== "pending") return false;
  if (challenge && Date.parse(challenge.expiresAt) <= Date.now()) return false;
  return poll?.status === "pending" ? poll.pollIntervalMs : (challenge?.pollIntervalMs ?? false);
}

function codexTerminalError(status: Poll["status"]) {
  if (status === "denied") return "ChatGPT Codex login was denied.";
  if (status === "expired") return "ChatGPT Codex login expired. Start it again.";
  return null;
}

/**
 * The ChatGPT device-authorization flow against Doable's `/api/codex`: start shows the
 * user code, a poll query runs one server step per provider interval, and the challenge's
 * expiry ends the flow locally even when polls keep failing.
 */
export function useCodexConnection() {
  const queryClient = useQueryClient();
  const connection = useQuery(codexConnectionQueryOptions());
  const [flow, setFlow] = useState<{ attemptId: string; challenge: Challenge } | null>(null);
  // Terminal login outcomes (denied, expired) are poll results, kept until the next action.
  const [loginError, setLoginError] = useState<string | null>(null);

  const start = useMutation({
    mutationKey: ["codex-connection", "start"],
    retry: false,
    mutationFn: async () =>
      challengeSchema.parse(await codexAction("start", "Could not start ChatGPT Codex login.")),
    onSuccess: (challenge) => setFlow({ attemptId: crypto.randomUUID(), challenge }),
  });

  const disconnect = useMutation({
    mutationKey: ["codex-connection", "disconnect"],
    retry: false,
    mutationFn: () =>
      codexAction("disconnect", "Could not remove the connection. Check its status and try again."),
    onSuccess: () =>
      queryClient.setQueryData(codexConnectionQueryOptions().queryKey, { connected: false }),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: codexConnectionQueryOptions().queryKey,
        exact: true,
      }),
  });

  function finish(attemptId: string, poll: Poll) {
    if (poll.status === "pending") return;
    setFlow((current) => (current?.attemptId === attemptId ? null : current));
    const terminalError = codexTerminalError(poll.status);
    if (terminalError) setLoginError(terminalError);
    if (poll.status !== "completed") return;
    queryClient.setQueryData(codexConnectionQueryOptions().queryKey, { connected: true });
    void queryClient.invalidateQueries({ queryKey: ["models", "codex"] });
    toast.success("ChatGPT Codex connected");
  }

  const poll = useQuery({
    queryKey: codexPollQueryKey(flow?.attemptId),
    enabled: flow !== null,
    queryFn: async ({ signal }) => {
      if (!flow) throw new Error("ChatGPT Codex login is not active.");
      const result = pollSchema.parse(
        await codexAction("poll", "Could not check ChatGPT Codex login."),
      );
      // A cancelled or expired attempt must not complete a dismissed login.
      if (!signal.aborted) finish(flow.attemptId, result);
      return result;
    },
    refetchInterval: (query) => codexPollInterval(query.state.data, flow?.challenge),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Repeated poll errors never produce a terminal response, so the challenge expiry is
  // enforced locally: when it passes, stop the flow and say how to recover.
  const expiresAt = flow?.challenge.expiresAt;
  const attemptId = flow?.attemptId;
  useEffect(() => {
    if (!expiresAt) return;
    const expire = () => {
      setFlow(null);
      setLoginError("ChatGPT Codex login expired. Start it again.");
      void queryClient.cancelQueries({ queryKey: codexPollQueryKey(attemptId) });
    };
    const remaining = Date.parse(expiresAt) - Date.now();
    if (remaining <= 0) {
      expire();
      return;
    }
    const timer = setTimeout(expire, remaining);
    return () => clearTimeout(timer);
  }, [attemptId, expiresAt, queryClient]);

  function connect() {
    if (start.isPending || flow) return;
    setLoginError(null);
    disconnect.reset();
    // User-gesture synchronous: popup blockers reject window.open from async continuations.
    window.open(CODEX_CHATGPT_VERIFICATION_URI, "_blank", "noopener,noreferrer");
    start.mutate();
  }

  function cancel() {
    const key = codexPollQueryKey(flow?.attemptId);
    setFlow(null);
    // A provider request already at the server may finish; it must not complete this login.
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.removeQueries({ queryKey: key });
  }

  const pendingMessage = disconnect.isPending
    ? "Removing connection"
    : start.isPending
      ? "Starting ChatGPT login"
      : flow
        ? "Waiting for ChatGPT approval"
        : null;

  return {
    connection,
    challenge: flow?.challenge ?? null,
    pollError: poll.isError && flow ? "Could not check ChatGPT Codex login. Retrying." : null,
    error: loginError ?? start.error?.message ?? disconnect.error?.message ?? null,
    pendingMessage,
    busy: start.isPending || disconnect.isPending || flow !== null,
    connect,
    cancel,
    disconnect,
  };
}

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";

/**
 * The native `claude setup-token` result: not an API key or a copied browser session.
 * Real tokens are about a hundred characters; the cap keeps a send within the runtime's 64 KiB.
 */
export const ClaudeSetupTokenSchema = z
  .string()
  .min(40)
  .max(4096)
  .regex(/^sk-ant-oat01-[A-Za-z0-9_-]+$/u);

export const CLAUDE_SETUP_TOKEN_PROBLEM =
  "That isn't a Claude setup token. Run claude setup-token and paste what it prints.";

/** Why a pasted value is not a setup token, or null when it is (or the field is still empty). */
export function claudeSetupTokenProblem(value: string) {
  const token = value.trim();
  if (!token || ClaudeSetupTokenSchema.safeParse(token).success) return null;
  return CLAUDE_SETUP_TOKEN_PROBLEM;
}

/**
 * `connected`: Claude turns use the owner's token. `rejected`: Claude refused it on a turn, and
 * Claude sends wait for a new one. `not-connected`: turns use Doable's server token.
 */
const ClaudeConnectionStatusSchema = z.enum(["connected", "rejected", "not-connected"]);
// `provided`: a reviewer account, whose Claude apps always use Doable's server token.
const connectionSchema = z.object({
  status: ClaudeConnectionStatusSchema,
  provided: z.boolean().optional(),
});
const errorSchema = z.object({ error: z.string().max(200) });

export const claudeConnectionQueryOptions = () =>
  queryOptions({
    queryKey: ["claude-connection"],
    queryFn: async () => {
      const response = await fetch("/api/claude", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load connections.");
      return connectionSchema.parse(await response.json());
    },
    // A turn can mark the token rejected at any time; opening Connections reads it again.
    staleTime: 0,
  });

async function claudeAction(body: { action: "connect"; token: string } | { action: "remove" }) {
  const response = await fetch("/api/claude", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const failure = errorSchema.safeParse(await response.json().catch(() => null));
    throw new Error(
      failure.data?.error ??
        (body.action === "connect"
          ? "Could not save the token. Try again."
          : "Could not remove the connection. Check its status and try again."),
    );
  }
  return connectionSchema.parse(await response.json());
}

/**
 * The pasted Claude subscription connection against Doable's `/api/claude`: the server
 * checks the token's shape and stores it encrypted; the browser only ever reads the status.
 */
export function useClaudeConnection() {
  const queryClient = useQueryClient();
  const connection = useQuery(claudeConnectionQueryOptions());
  const settle = () =>
    queryClient.invalidateQueries({
      queryKey: claudeConnectionQueryOptions().queryKey,
      exact: true,
    });

  const connect = useMutation({
    mutationKey: ["claude-connection", "connect"],
    retry: false,
    mutationFn: (token: string) => claudeAction({ action: "connect", token }),
    onSuccess: (result) => {
      queryClient.setQueryData(claudeConnectionQueryOptions().queryKey, result);
      toast.success("Claude Code connected");
    },
    onSettled: settle,
  });

  const remove = useMutation({
    mutationKey: ["claude-connection", "remove"],
    retry: false,
    mutationFn: () => claudeAction({ action: "remove" }),
    onSuccess: (result) =>
      queryClient.setQueryData(claudeConnectionQueryOptions().queryKey, result),
    onSettled: settle,
  });

  return { connection, connect, remove };
}

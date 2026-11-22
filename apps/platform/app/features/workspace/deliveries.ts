import { useMutationState, useQueryClient, type Mutation } from "@tanstack/react-query";
import { z } from "zod";

import {
  ChatActionError,
  chatActionAnswered,
  chatActionKey,
  composerSubmission,
  type useProjectChat,
} from "./chat";
import type { Delivery } from "./components/transcript";
import type { useOpeningMessage } from "./send";

type Chat = ReturnType<typeof useProjectChat>;
type Opening = NonNullable<ReturnType<typeof useOpeningMessage>>;

/** A message on its own bubble, keyed by the delivery it belongs to. */
export type KeyedDelivery = { key: string; delivery: Delivery };

const sentAction = composerSubmission.extend({ action: z.literal("send") });

function openingDelivery(first: Opening): KeyedDelivery {
  const { submission, error, retry, discard } = first;
  return {
    key: "opening",
    delivery:
      error === undefined
        ? { ...submission, state: "sending" }
        : { ...submission, state: "unconfirmed", error, retry, discard },
  };
}

const sendState = ({ mutationId, state }: Mutation) => ({
  id: mutationId,
  status: state.status,
  variables: state.variables,
  context: state.context,
  error: state.error?.message,
  refused: state.error instanceof ChatActionError && state.error.refused,
  connect: state.error instanceof ChatActionError && state.error.connect,
});

/**
 * One send's bubble, if it still owes one. A delivered send read back from a replay (returning
 * to the app) waits for the stream rather than show as sending.
 */
function sendDelivery(
  send: ReturnType<typeof sendState>,
  { chat, forget }: { chat: Chat; forget: (id: number) => void },
): KeyedDelivery | undefined {
  const input = sentAction.safeParse(send.variables).data;
  const snapshot = { turns: chat.turns ?? [], queued: chat.queued ?? null };
  if (!input || send.status === "idle" || chatActionAnswered(send, snapshot)) return undefined;
  const { action: _send, ...submission } = input;
  const key = `send:${send.id}`;
  const connected = chat.connection === "connected";
  if (send.status !== "error")
    return send.status === "pending" || connected
      ? { key, delivery: { ...submission, state: "sending" } }
      : undefined;
  const retry = () => {
    forget(send.id);
    chat.action.mutate(input);
  };
  return {
    key,
    delivery: {
      ...submission,
      state: "failed",
      error: send.error ?? "The sandbox did not confirm this action.",
      refused: send.refused,
      connect: send.connect,
      retry: connected ? retry : undefined,
      discard: () => forget(send.id),
    },
  };
}

/**
 * Every message this page still owes the owner a state for, oldest first: the first message,
 * then each send that is pending, delivered but not yet echoed, or failed. A failed send keeps
 * its bubble whatever runs after it, until Retry, Discard or the journal records it.
 */
export function useMessageDeliveries(
  projectId: string,
  chat: Chat,
  first: Opening | undefined,
): KeyedDelivery[] {
  const queryClient = useQueryClient();
  const sends = useMutationState({
    filters: { mutationKey: chatActionKey(projectId), exact: true },
    select: sendState,
  });
  const forget = (id: number) => {
    const cache = queryClient.getMutationCache();
    const mutation = cache.getAll().find((entry) => entry.mutationId === id);
    if (mutation) cache.remove(mutation);
  };
  const deliveries = sends.flatMap((send) => sendDelivery(send, { chat, forget }) ?? []);
  return first ? [openingDelivery(first), ...deliveries] : deliveries;
}

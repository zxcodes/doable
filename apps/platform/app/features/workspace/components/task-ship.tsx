import { Rocket01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutationState } from "@tanstack/react-query";
import { useId, useState } from "react";
import { z } from "zod";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { chatActionKey } from "../chat";

const firstShipPrompt =
  "Ship this project to GitHub. Review the changes and make sure no secrets or credentials will be published. Commit the project changes, create a new public repository under my GitHub account using a name based on the project, and push the commit to its default branch. If this workspace already has a remote, stop and tell me instead of replacing it. Confirm the repository URL and pushed commit when done.";

function shipPrompt(repository: string | undefined) {
  if (!repository) return firstShipPrompt;
  return `Ship the latest changes to GitHub. Review the changes and make sure no secrets or credentials will be published. Commit the project changes and push the commit to the default branch of https://github.com/${repository}. Do not create another repository. Confirm the pushed commit when done.`;
}

const SentPrompt = z.object({ action: z.literal("send"), prompt: z.string() });

/**
 * The app header's primary action, reachable whether or not the stage is open. While the app cannot take a message Ship stays pressable but
 * inert: its reason is the accessible description, the hover tooltip and, on press, a popover
 * (touch cannot hover), like Send.
 */
export function TaskShip({
  projectId,
  repository,
  onSend,
  disabledReason,
}: {
  projectId: string;
  repository?: string;
  /** Sends the shipping prompt; absent while the app cannot take a message. */
  onSend?: (prompt: string, onSent: () => void) => void;
  disabledReason?: string;
}) {
  const [open, setOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const reasonId = useId();
  const reason = onSend ? undefined : (disabledReason ?? "Shipping is unavailable right now");
  const button = (
    <Button
      size="xs"
      aria-disabled={reason ? true : undefined}
      aria-describedby={reason ? reasonId : undefined}
      onClick={reason ? undefined : () => setOpen(true)}
    >
      <HugeiconsIcon icon={Rocket01Icon} strokeWidth={1.75} data-icon="inline-start" />
      {/* Phones keep the icon in the crowded header; the word stays its accessible name. */}
      <span className="max-md:sr-only">Ship</span>
    </Button>
  );
  return (
    <>
      {reason ? (
        <Popover open={reasonOpen} onOpenChange={setReasonOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>{button}</PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">{reason}</TooltipContent>
          </Tooltip>
          <PopoverContent size="sm" side="bottom" align="end" role="status">
            <p className="text-muted-foreground">{reason}</p>
          </PopoverContent>
          <span id={reasonId} className="sr-only">
            {reason}
          </span>
        </Popover>
      ) : (
        button
      )}
      <TaskShipDialog
        projectId={projectId}
        repository={repository}
        open={open}
        onOpenChange={setOpen}
        onSend={onSend}
      />
    </>
  );
}

/**
 * The Ship confirmation. Doable's agent ships: Confirm sends the shipping prompt as the next
 * message, and the dialog closes once the sandbox accepts it.
 */
function TaskShipDialog({
  projectId,
  repository,
  open,
  onOpenChange,
  onSend,
}: {
  projectId: string;
  repository?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSend?: (prompt: string, onSent: () => void) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <div className="flex flex-col gap-1 pr-8">
          <DialogTitle>Ship changes</DialogTitle>
          <DialogDescription>Review the target before asking the agent to ship.</DialogDescription>
        </div>
        {open ? (
          <TaskShipConfirmation
            projectId={projectId}
            repository={repository}
            onSend={onSend}
            onSent={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function TaskShipConfirmation({
  projectId,
  repository,
  onSend,
  onSent,
}: {
  projectId: string;
  repository?: string;
  onSend?: (prompt: string, onSent: () => void) => void;
  onSent: () => void;
}) {
  const prompt = shipPrompt(repository);
  // Only sends made from this opening of the dialog speak for it.
  const [openedAt] = useState(Date.now);
  const ship = useMutationState({
    filters: {
      mutationKey: chatActionKey(projectId),
      exact: true,
      predicate: ({ state }) =>
        state.submittedAt >= openedAt &&
        SentPrompt.safeParse(state.variables).data?.prompt === prompt,
    },
    select: ({ state }) => ({
      pending: state.status === "pending",
      error: state.error instanceof Error ? state.error.message : undefined,
    }),
  }).at(-1);
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Repository</dt>
        <dd className="break-all">
          {repository ?? "New public repository on your GitHub account"}
        </dd>
        <dt className="text-muted-foreground">Target</dt>
        <dd className="font-medium break-words">Default branch</dd>
      </dl>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="link" size="sm">
            Resolved shipping prompt
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="max-h-64 overflow-auto rounded-lg bg-surface-sunken p-4 font-mono text-xs break-words whitespace-pre-wrap shadow-inset">
            {prompt}
          </pre>
        </CollapsibleContent>
      </Collapsible>
      {ship?.error ? (
        <Alert variant="destructive">
          <AlertDescription>{ship.error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button disabled={!onSend || ship?.pending} onClick={() => onSend?.(prompt, onSent)}>
          {ship?.pending ? <Spinner data-icon="inline-start" /> : null}Confirm Ship
        </Button>
      </div>
    </div>
  );
}

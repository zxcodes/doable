import { Delete02Icon, Key01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { HarnessMark } from "@/features/workspace/components/harness-mark";
import { sessionQueryOptions } from "@/features/workspace/queries";

import { claudeSetupTokenProblem, useClaudeConnection } from "./claude-connection";
import { useCodexConnection } from "./codex-connection";

const expiryFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

type CodexConnection = ReturnType<typeof useCodexConnection>;
type ClaudeConnection = ReturnType<typeof useClaudeConnection>;

const setupTokenCommand = <code className="font-mono text-foreground">claude setup-token</code>;

/** The Codex subscription login block: the device code, its page, Copy and Cancel. */
function CodexSubscriptionAuth({
  challenge,
  onCancelLogin,
}: {
  challenge: NonNullable<CodexConnection["challenge"]>;
  onCancelLogin: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Enter this code to finish connecting. It expires at{" "}
        <time dateTime={challenge.expiresAt} title={challenge.expiresAt}>
          {expiryFormat.format(new Date(challenge.expiresAt))}
        </time>
        .
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline">
          <a href={challenge.verificationUri} target="_blank" rel="noopener noreferrer">
            Open ChatGPT device page
          </a>
        </Button>
        <code className="font-mono text-base tracking-widest text-foreground select-all">
          {challenge.userCode}
        </code>
        <CopyButton
          value={challenge.userCode}
          label="Copy code"
          variant="secondary"
          size="default"
        />
        <Button type="button" variant="outline" onClick={onCancelLogin}>
          Cancel login
        </Button>
      </div>
    </div>
  );
}

function CodexConnectionStatus({ codex }: { codex: CodexConnection }) {
  if (codex.connection.isPending) return <Skeleton className="h-4 w-24" />;
  if (codex.connection.isError) return <StatusBadge tone="warning">Status unavailable</StatusBadge>;
  return codex.connection.data.connected ? (
    <StatusBadge tone="success">Connected</StatusBadge>
  ) : (
    <StatusBadge tone="neutral">Not connected</StatusBadge>
  );
}

function CodexConnectionActions({
  codex,
  onRemove,
}: {
  codex: CodexConnection;
  onRemove: () => void;
}) {
  // Reviewer connections are read-only; no owner's access is lent to reviewers.
  if (!codex.connection.data || codex.connection.data.provided) return null;
  if (!codex.connection.data.connected)
    return (
      <Button size="sm" aria-busy={codex.busy} disabled={codex.busy} onClick={codex.connect}>
        {codex.busy ? (
          <Spinner data-icon="inline-start" aria-hidden="true" />
        ) : (
          <HugeiconsIcon icon={Key01Icon} data-icon="inline-start" strokeWidth={1.75} />
        )}
        Connect with ChatGPT
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Actions for Codex">
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={codex.busy} onSelect={codex.connect}>
            <HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} />
            Reconnect
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" disabled={codex.busy} onSelect={onRemove}>
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} />
            Remove connection
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RemoveConnectionDialog({
  open,
  codex,
  onOpenChange,
}: {
  open: boolean;
  codex: CodexConnection;
  onOpenChange: (open: boolean) => void;
}) {
  const pending = codex.disconnect.isPending;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove Codex?</AlertDialogTitle>
          <AlertDialogDescription>
            Codex apps can't send messages until you connect again. App history and files are kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {codex.disconnect.error ? (
          <Alert variant="destructive">
            <AlertDescription>{codex.disconnect.error.message}</AlertDescription>
          </Alert>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(event) => {
              event.preventDefault();
              codex.disconnect.mutate(undefined, { onSuccess: () => onOpenChange(false) });
            }}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Remove connection
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ClaudeConnectionStatus({ claude }: { claude: ClaudeConnection }) {
  if (claude.connect.isPending) return <StatusBadge tone="running">Checking the token</StatusBadge>;
  if (claude.connection.isPending) return <Skeleton className="h-4 w-24" />;
  // A failed refresh keeps the last status it read; the notice below says the refresh failed.
  if (!claude.connection.data) return <StatusBadge tone="warning">Status unavailable</StatusBadge>;
  const { status } = claude.connection.data;
  return (
    <>
      {status === "connected" ? (
        <StatusBadge tone="success">Connected</StatusBadge>
      ) : status === "rejected" ? (
        <StatusBadge tone="danger">Token rejected</StatusBadge>
      ) : (
        <StatusBadge tone="neutral">Not connected</StatusBadge>
      )}
      <span aria-hidden="true">·</span>
      <span>{status === "not-connected" ? "Using Doable's server token" : "Claude Pro/Max"}</span>
    </>
  );
}

function ClaudeConnectionActions({
  claude,
  pasting,
  onConnect,
  onRemove,
}: {
  claude: ClaudeConnection;
  pasting: boolean;
  onConnect: () => void;
  onRemove: () => void;
}) {
  // A reviewer's Claude apps run on the dedicated judging credential.
  if (!claude.connection.data?.status || claude.connection.data.provided) return null;
  if (pasting || claude.connect.isPending) return null;
  const { status } = claude.connection.data;
  const busy = claude.remove.isPending;
  if (status !== "connected")
    return (
      <Button size="sm" aria-busy={busy} disabled={busy} onClick={onConnect}>
        <HugeiconsIcon icon={Key01Icon} data-icon="inline-start" strokeWidth={1.75} />
        {status === "rejected" ? "Reconnect" : "Connect"}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Actions for Claude Code" disabled={busy}>
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={busy} onSelect={onConnect}>
            <HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} />
            Reconnect
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" disabled={busy} onSelect={onRemove}>
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} />
            Remove connection
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The Claude subscription field: paste the `claude setup-token` result. */
function ClaudeTokenForm({
  claude,
  draft,
  onDraftChange,
  onCancel,
}: {
  claude: ClaudeConnection;
  draft: string;
  onDraftChange: (draft: string) => void;
  onCancel: () => void;
}) {
  const pending = claude.connect.isPending;
  // A setup token has a fixed shape; say what is wrong before the server refuses it, once the
  // owner tried to connect it or left the field with something in it.
  const [attempted, setAttempted] = useState(false);
  const problem = attempted ? claudeSetupTokenProblem(draft) : null;
  const shapeOk = claudeSetupTokenProblem(draft) === null;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setAttempted(true);
        if (pending || !shapeOk || !draft.trim()) return;
        claude.connect.mutate(draft.trim(), { onSuccess: onCancel });
      }}
    >
      <Field>
        <FieldLabel htmlFor="claude-setup-token">Claude setup token</FieldLabel>
        <Input
          id="claude-setup-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="sk-ant-oat01-"
          disabled={pending}
          value={draft}
          aria-invalid={problem ? true : undefined}
          aria-describedby={
            problem
              ? "claude-setup-token-help claude-setup-token-problem"
              : "claude-setup-token-help"
          }
          onBlur={() => {
            if (draft.trim()) setAttempted(true);
          }}
          onChange={(event) => {
            claude.connect.reset();
            onDraftChange(event.target.value);
          }}
        />
        <FieldDescription id="claude-setup-token-help">
          Run {setupTokenCommand} on your computer and paste the token. It uses your Claude Pro or
          Max plan and lasts a year.
        </FieldDescription>
      </Field>
      {problem ? (
        <Alert variant="destructive" id="claude-setup-token-problem">
          <AlertDescription>
            That isn&apos;t a Claude setup token. Run {setupTokenCommand} and paste what it prints.
          </AlertDescription>
        </Alert>
      ) : claude.connect.error ? (
        <Alert variant="destructive">
          <AlertDescription>{claude.connect.error.message}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || problem !== null || !draft.trim()}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Connect
        </Button>
      </div>
    </form>
  );
}

function RemoveClaudeDialog({
  open,
  claude,
  onOpenChange,
}: {
  open: boolean;
  claude: ClaudeConnection;
  onOpenChange: (open: boolean) => void;
}) {
  const pending = claude.remove.isPending;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove Claude Code?</AlertDialogTitle>
          <AlertDialogDescription>
            Claude apps go back to Doable&apos;s server token. App history and files are kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {claude.remove.error ? (
          <Alert variant="destructive">
            <AlertDescription>{claude.remove.error.message}</AlertDescription>
          </Alert>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(event) => {
              event.preventDefault();
              claude.remove.mutate(undefined, { onSuccess: () => onOpenChange(false) });
            }}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Remove connection
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Under the group: the device code while signing in, else how to connect a missing Codex. */
function CodexSignInHint({ codex }: { codex: CodexConnection }) {
  if (codex.challenge)
    return <CodexSubscriptionAuth challenge={codex.challenge} onCancelLogin={codex.cancel} />;
  // A reviewer cannot connect one: Doable provides it, or Codex is unavailable.
  if (!codex.connection.data || codex.connection.data.provided || codex.connection.data.connected)
    return null;
  return (
    <p className="text-sm text-muted-foreground">
      Sign in with the ChatGPT device code. This uses your Codex subscription, not an OpenAI API
      key.
    </p>
  );
}

function ConnectionsPanel() {
  const codex = useCodexConnection();
  const claude = useClaudeConnection();
  const [removing, setRemoving] = useState(false);
  const [removingClaude, setRemovingClaude] = useState(false);
  // The pasted token while the Claude form is open; null when it is closed.
  const [claudeDraft, setClaudeDraft] = useState<string | null>(null);
  // Both statuses come from the same server; one failed load is one notice.
  const failed = [claude.connection, codex.connection].filter((query) => query.isError);
  const openClaudeForm = () => {
    claude.connect.reset();
    setClaudeDraft("");
  };
  return (
    <>
      <ItemGroup variant="surface" aria-label="Connections">
        <Item role="listitem" size="sm">
          <ItemMedia>
            <HarnessMark harness="claude" className="size-4" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Claude Code</ItemTitle>
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <ClaudeConnectionStatus claude={claude} />
            </div>
          </ItemContent>
          <ItemActions>
            <ClaudeConnectionActions
              claude={claude}
              pasting={claudeDraft !== null}
              onConnect={openClaudeForm}
              onRemove={() => setRemovingClaude(true)}
            />
          </ItemActions>
        </Item>
        <Item role="listitem" size="sm">
          <ItemMedia>
            <HarnessMark harness="codex" className="size-4" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Codex</ItemTitle>
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <CodexConnectionStatus codex={codex} />
              <span aria-hidden="true">·</span>
              <span>
                {codex.connection.data?.provided ? "Provided by Doable" : "ChatGPT Plus/Pro"}
              </span>
            </div>
          </ItemContent>
          <ItemActions>
            <CodexConnectionActions codex={codex} onRemove={() => setRemoving(true)} />
          </ItemActions>
        </Item>
      </ItemGroup>
      {claudeDraft !== null ? (
        <ClaudeTokenForm
          claude={claude}
          draft={claudeDraft}
          onDraftChange={setClaudeDraft}
          onCancel={() => setClaudeDraft(null)}
        />
      ) : claude.connection.data?.status === "rejected" ? (
        <Alert variant="destructive">
          <AlertDescription>
            Claude refused this token. It may have expired; connect again with a new one.
          </AlertDescription>
        </Alert>
      ) : null}
      <CodexSignInHint codex={codex} />
      {codex.pendingMessage && !removing ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {codex.pendingMessage}
        </p>
      ) : null}
      {failed.length ? (
        <Alert variant="destructive">
          <AlertDescription>Could not load connections.</AlertDescription>
          <Button
            variant="link"
            size="sm"
            disabled={failed.some((query) => query.isFetching)}
            onClick={() => failed.forEach((query) => void query.refetch())}
          >
            Try again
          </Button>
        </Alert>
      ) : null}
      {codex.error && !removing ? (
        <Alert variant="destructive">
          <AlertDescription>{codex.error}</AlertDescription>
        </Alert>
      ) : codex.pollError ? (
        <Alert variant="warning">
          <AlertDescription>{codex.pollError}</AlertDescription>
        </Alert>
      ) : null}
      <RemoveClaudeDialog
        open={removingClaude}
        claude={claude}
        onOpenChange={(open) => {
          setRemovingClaude(open);
          if (!open) claude.remove.reset();
        }}
      />
      <RemoveConnectionDialog
        open={removing}
        codex={codex}
        onOpenChange={(open) => {
          setRemoving(open);
          if (!open) codex.disconnect.reset();
        }}
      />
    </>
  );
}

/**
 * Doable's Connections: connection settings for Doable's two agents, Claude
 * Code on a pasted `claude setup-token` and Codex on the owner's ChatGPT subscription. Closing
 * the dialog ends a login in progress and drops a token not yet saved.
 */
export function ConnectionsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const reviewer = !!useQuery(sessionQueryOptions()).data?.reviewer;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
        // Opened from the composer's picker, React events would bubble through the portal to
        // the composer, whose addon moves focus on click.
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex flex-col gap-1 pr-8">
          <DialogTitle size="lg">Connections</DialogTitle>
          <DialogDescription>
            {reviewer
              ? "Reviewer accounts use the agents Doable provides."
              : "Connect a coding agent with your own subscription."}
          </DialogDescription>
        </div>
        {/* Mounted only while open, so closing the dialog drops the login it was running. */}
        {open ? <ConnectionsPanel /> : null}
      </DialogContent>
    </Dialog>
  );
}

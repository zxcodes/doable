import { Delete02Icon, Key01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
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

import { useCodexConnection } from "./codex-connection";

const expiryFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

type CodexConnection = ReturnType<typeof useCodexConnection>;

/** Doable's Codex subscription login block: the device code, its page, Copy and Cancel. */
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
  if (!codex.connection.data) return null;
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

function ConnectionsPanel() {
  const codex = useCodexConnection();
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <ItemGroup variant="surface" aria-label="Connections">
        <Item role="listitem" size="sm">
          <ItemMedia>
            <HarnessMark harness="codex" className="size-4" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Codex</ItemTitle>
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <CodexConnectionStatus codex={codex} />
              <span aria-hidden="true">·</span>
              <span>ChatGPT Plus/Pro</span>
            </div>
          </ItemContent>
          <ItemActions>
            <CodexConnectionActions codex={codex} onRemove={() => setRemoving(true)} />
          </ItemActions>
        </Item>
      </ItemGroup>
      {codex.challenge ? (
        <CodexSubscriptionAuth challenge={codex.challenge} onCancelLogin={codex.cancel} />
      ) : codex.connection.data && !codex.connection.data.connected ? (
        <p className="text-sm text-muted-foreground">
          Sign in with the ChatGPT device code. This uses your Codex subscription, not an OpenAI API
          key.
        </p>
      ) : null}
      {codex.pendingMessage && !removing ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {codex.pendingMessage}
        </p>
      ) : null}
      {codex.connection.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{codex.connection.error.message}</AlertDescription>
          <Button
            variant="link"
            size="sm"
            disabled={codex.connection.isFetching}
            onClick={() => void codex.connection.refetch()}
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
 * Doable's Connections: Doable's connection settings trimmed to the one connection Doable
 * has, Codex on the owner's ChatGPT subscription. Closing the dialog ends a login in progress.
 */
export function ConnectionsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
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
          <DialogDescription>Connect a coding agent with your own subscription.</DialogDescription>
        </div>
        {/* Mounted only while open, so closing the dialog drops the login it was running. */}
        {open ? <ConnectionsPanel /> : null}
      </DialogContent>
    </Dialog>
  );
}

import { Share01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
  type UseMutationResult,
} from "@tanstack/react-query";
import { useRef, useState } from "react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";

const sharingResponse = z.object({ url: z.url({ protocol: /^https?$/u }).nullable() });
type Sharing = z.infer<typeof sharingResponse>;

async function requestShare(
  endpoint: string,
  method: "GET" | "POST" | "DELETE",
  signal?: AbortSignal,
) {
  const response = await fetch(endpoint, { method, signal, cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Preview sharing request failed");
  if (method === "DELETE") {
    if (response.status !== 204) throw new Error("Could not confirm revocation");
    return { url: null };
  }
  const data = sharingResponse.parse(await response.json());
  if (method === "POST" && !data.url) throw new Error("No share link was returned");
  return data;
}

export function PreviewSharingDialog({
  projectId,
  canCreate,
}: {
  projectId: string;
  canCreate: boolean;
}) {
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/preview-share`;
  const key = ["preview-share", projectId];
  const sharing = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => requestShare(endpoint, "GET", signal),
    enabled: open,
    retry: false,
  });
  const change = useMutation({
    mutationFn: (method: "POST" | "DELETE") => requestShare(endpoint, method),
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: (data) => {
      client.setQueryData(key, data);
    },
    // A lost response does not establish whether the server applied the write.
    onError: () => client.invalidateQueries({ queryKey: key }),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (change.isPending) return;
        if (!value) change.reset();
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label="Share preview">
          <HugeiconsIcon
            icon={Share01Icon}
            strokeWidth={1.75}
            data-icon="inline-start"
            aria-hidden
          />
          Share
        </Button>
      </DialogTrigger>
      <DialogContent
        ref={content}
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus();
        }}
      >
        <div className="flex min-w-0 flex-col gap-1 pr-8">
          <DialogTitle>Share preview</DialogTitle>
          <DialogDescription>
            Anyone with the link can open the live app without signing in while the preview is
            running. The link does not share this conversation.
          </DialogDescription>
        </div>
        <SharingActions sharing={sharing} change={change} canCreate={canCreate} />
      </DialogContent>
    </Dialog>
  );
}

function SharingActions({
  sharing,
  change,
  canCreate,
}: {
  sharing: UseQueryResult<Sharing>;
  change: UseMutationResult<Sharing, Error, "POST" | "DELETE">;
  canCreate: boolean;
}) {
  const url = sharing.data?.url;
  const busy = change.isPending || sharing.isFetching;
  if (sharing.isPending)
    return <Skeleton className="h-9 w-full" role="status" aria-label="Checking sharing status" />;
  if (sharing.isError)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-destructive">
          Could not check sharing status.
        </p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void sharing.refetch()}>
          Retry
        </Button>
      </div>
    );
  return (
    <>
      {url ? (
        <>
          <p
            className="wrap-anywhere select-all font-mono text-sm"
            aria-label="Public preview link"
          >
            {url}
          </p>
          <div className="flex flex-wrap justify-between gap-2">
            <CopyButton value={url} label="Copy link" disabled={busy} />
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => change.mutate("DELETE")}
            >
              {change.isPending ? (
                <Spinner data-icon="inline-start" aria-label="Stopping sharing" />
              ) : null}
              Stop sharing
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">
            {canCreate ? "No public link is active." : "Start the preview to create a link."}
          </p>
          <Button size="sm" disabled={!canCreate || busy} onClick={() => change.mutate("POST")}>
            {change.isPending ? (
              <Spinner data-icon="inline-start" aria-label="Creating link" />
            ) : null}
            Create link
          </Button>
        </div>
      )}
      {change.isError ? (
        <p role="alert" className="text-destructive">
          {change.variables === "DELETE"
            ? "Could not confirm that sharing stopped."
            : "Could not confirm that a link was created."}
        </p>
      ) : null}
    </>
  );
}

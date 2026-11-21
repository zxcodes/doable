import { Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, useRouter, useRouterState } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";

export function ErrorBoundary() {
  const router = useRouter();
  const retrying = useRouterState({ select: (state) => state.isLoading });

  const content = (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} />
        </EmptyMedia>
        <EmptyTitle>Something went wrong</EmptyTitle>
        <EmptyDescription>
          Retry loading this page. If it still won’t open, go home and try another app.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={retrying}
            onClick={() => void router.invalidate()}
          >
            {retrying ? <Spinner data-icon="inline-start" /> : null}
            Retry
          </Button>
          <Button size="sm" asChild>
            <Link to="/">Go home</Link>
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  );

  // Root errors render outside the authenticated shell; keep recovery independent of it.
  return (
    <AppShell>
      <div className="mx-auto flex min-h-full max-w-5xl items-center px-4 py-12 md:px-6">
        {content}
      </div>
    </AppShell>
  );
}

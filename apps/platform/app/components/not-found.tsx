import { ArrowLeft01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, useRouter } from "@tanstack/react-router";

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

export function NotFound() {
  const router = useRouter();

  return (
    <AppShell>
      <div className="mx-auto flex min-h-full max-w-5xl items-center px-4 py-12 md:px-6">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} />
            </EmptyMedia>
            <EmptyTitle>Page not found</EmptyTitle>
            <EmptyDescription>
              This page doesn’t exist. Check the link, or go back to your apps.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="outline" size="sm" onClick={() => router.history.back()}>
                <HugeiconsIcon icon={ArrowLeft01Icon} data-icon="inline-start" strokeWidth={1.75} />
                Go back
              </Button>
              <Button size="sm" asChild>
                <Link to="/">Go home</Link>
              </Button>
            </div>
          </EmptyContent>
        </Empty>
      </div>
    </AppShell>
  );
}

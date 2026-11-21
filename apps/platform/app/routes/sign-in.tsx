import { GithubIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { StatusMark } from "@/components/ui/status-mark";
import { sessionQueryOptions } from "@/features/workspace/queries";

const redirectSchema = z.object({ url: z.url() });

export const Route = createFileRoute("/sign-in")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions());
    if (session?.enabled) throw redirect({ to: "/" });
  },
  component: SignIn,
});

function GateCard({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
      <div className="flex w-full max-w-100 flex-col rounded-panel bg-panel p-7 shadow-panel">
        <div className="mb-7 flex items-center gap-2.25 text-wordmark font-semibold">
          <StatusMark status="published" size="brand" tone="ink" label="Doable" />
          Doable
        </div>
        {children}
      </div>
    </main>
  );
}

function SignIn() {
  const queryClient = useQueryClient();
  const session = useQuery(sessionQueryOptions()).data;
  const signIn = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/auth/sign-in/social", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "github", callbackURL: "/" }),
      });
      if (!response.ok) throw new Error("GitHub sign-in is unavailable. Try again shortly.");
      window.location.assign(redirectSchema.parse(await response.json()).url);
    },
  });
  const signOut = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error("Signing out failed. Try again.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionQueryOptions().queryKey }),
  });
  const error = signIn.error ?? signOut.error;

  if (session)
    return (
      <GateCard>
        <div className="mb-4 flex items-center gap-2 text-ui text-muted-foreground">
          <span
            aria-hidden
            className="grid size-5 flex-none place-items-center rounded-full bg-surface-sunken text-2xs font-semibold text-foreground"
          >
            {session.name.charAt(0).toUpperCase()}
          </span>
          Signed in as <span className="font-mono text-code">{session.name}</span>
        </div>
        <h1 className="text-gate font-semibold">This account isn't enabled yet</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Doable is a private demo. Ask the owner to add your GitHub account, then reload this page.
        </p>
        <Button
          variant="outline"
          size="gate"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          Sign out
        </Button>
        {error ? (
          <p role="alert" className="mt-3 text-xs text-destructive">
            {error.message}
          </p>
        ) : null}
      </GateCard>
    );

  return (
    <GateCard>
      <h1 className="text-gate font-semibold">Build an app by describing it</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Describe what you want. Doable writes it, builds it and gives you a link you can open.
      </p>
      <Button size="gate" disabled={signIn.isPending} onClick={() => signIn.mutate()}>
        <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} />
        Sign in with GitHub
      </Button>
      <p className="mt-3 text-xs text-faint">
        Doable creates public repositories on your GitHub account for the apps you build.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {error.message}
        </p>
      ) : null}
    </GateCard>
  );
}

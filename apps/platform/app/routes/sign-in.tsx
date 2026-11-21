import { GithubIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useHydrated } from "@tanstack/react-router";
import { z } from "zod";

import { BrandMark } from "@/components/brand-mark";
import { MAIN_CONTENT_ID } from "@/components/main-content";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { LoginBranding } from "@/features/auth/login-branding";
import { sessionQueryOptions } from "@/features/workspace/queries";

const redirectSchema = z.object({ url: z.url() });

export const Route = createFileRoute("/sign-in")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions());
    if (session?.enabled) throw redirect({ to: "/" });
  },
  head: () => ({ meta: [{ title: "Sign in — Doable" }] }),
  component: SignIn,
});

function SignIn() {
  const hydrated = useHydrated();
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
  const errorMessage = (session ? signOut.error : signIn.error)?.message;

  return (
    <main
      id={MAIN_CONTENT_ID}
      data-slot="auth-layout"
      className="flex h-dvh flex-col overflow-hidden bg-background text-foreground lg:grid lg:grid-cols-2 lg:p-3"
    >
      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-y-auto px-6 py-8 md:px-10 lg:p-12"
        aria-labelledby="login-title"
      >
        <div className="my-auto flex w-full max-w-sm shrink-0 flex-col gap-8">
          <Link
            to="/"
            className="flex w-fit items-center gap-2.5 rounded-md text-base font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <BrandMark />
            Doable
          </Link>
          <header className="flex flex-col gap-2">
            <h1 id="login-title" className="text-3xl font-medium tracking-tight">
              {session ? "This account isn't enabled yet" : "Welcome to Doable"}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {session
                ? "Doable is a private demo. Ask the owner to add your GitHub account, then reload this page."
                : "Sign in or create an account with GitHub. Doable can create public repositories on your GitHub account when you ask it to."}
            </p>
          </header>
          <div className="flex flex-col gap-4">
            {session ? (
              <>
                <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                  <Avatar size="sm">
                    <AvatarImage src={session.image ?? undefined} alt="" />
                    <AvatarFallback>{session.name.charAt(0).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 truncate">
                    Signed in as <span className="font-medium text-foreground">{session.name}</span>
                  </span>
                </div>
                <Button
                  variant="outline"
                  disabled={!hydrated || signOut.isPending}
                  onClick={() => signOut.mutate()}
                >
                  {signOut.isPending ? <Spinner data-icon="inline-start" /> : null}
                  Sign out
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                disabled={!hydrated || signIn.isPending}
                onClick={() => signIn.mutate()}
                aria-label="Continue with GitHub"
              >
                {signIn.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <HugeiconsIcon icon={GithubIcon} data-icon="inline-start" strokeWidth={1.75} />
                )}
                GitHub
              </Button>
            )}
            {errorMessage ? (
              <Alert variant="destructive">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </div>
      </section>
      <LoginBranding />
    </main>
  );
}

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
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { LoginBranding } from "@/features/auth/login-branding";
import { reviewerSignInQueryOptions, sessionQueryOptions } from "@/features/workspace/queries";

const redirectSchema = z.object({ url: z.url() });

export const Route = createFileRoute("/sign-in")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions());
    if (session?.enabled) throw redirect({ to: "/" });
  },
  loader: ({ context }) => context.queryClient.ensureQueryData(reviewerSignInQueryOptions()),
  head: () => ({ meta: [{ title: "Sign in — Doable" }] }),
  component: SignIn,
});

function SignIn() {
  const hydrated = useHydrated();
  const queryClient = useQueryClient();
  const session = useQuery(sessionQueryOptions()).data;
  const reviewers = useQuery(reviewerSignInQueryOptions()).data?.open;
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
                : "Sign in with GitHub. Doable can create public repositories on your GitHub account when you ask it to."}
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
            {!session && reviewers ? <ReviewerSignIn /> : null}
          </div>
        </div>
      </section>
      <LoginBranding />
    </main>
  );
}

const reviewerFailure = (status: number) =>
  status === 401
    ? "Wrong email or password."
    : status === 429
      ? "Too many attempts. Wait a few seconds and try again."
      : status === 403 || status === 404
        ? "Reviewer sign-in is closed."
        : "Reviewer sign-in failed. Try again.";

/**
 * The hackathon reviewer accounts' email and password form, shown only while reviewer mode is on
 * (DESIGN.md "Sign-in"). A success reloads into the workspace, as GitHub's callback does.
 */
function ReviewerSignIn() {
  const hydrated = useHydrated();
  const signIn = useMutation({
    mutationFn: async (form: FormData) => {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      }).catch(() => null);
      if (!response?.ok) throw new Error(reviewerFailure(response?.status ?? 0));
      window.location.assign("/");
    },
  });
  return (
    <form
      className="flex flex-col gap-4"
      aria-labelledby="reviewer-sign-in"
      onSubmit={(event) => {
        event.preventDefault();
        signIn.mutate(new FormData(event.currentTarget));
      }}
    >
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Separator className="flex-1" />
        <h2 id="reviewer-sign-in">Reviewer sign-in</h2>
        <Separator className="flex-1" />
      </div>
      <Field>
        <FieldLabel htmlFor="reviewer-email">Email</FieldLabel>
        <Input
          id="reviewer-email"
          name="email"
          type="email"
          autoComplete="username"
          placeholder="reviewer1@doable.farmaan.dev"
          required
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="reviewer-password">Password</FieldLabel>
        <Input
          id="reviewer-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </Field>
      <Button type="submit" variant="outline" disabled={!hydrated || signIn.isPending}>
        {signIn.isPending ? <Spinner data-icon="inline-start" /> : null}
        Sign in as reviewer
      </Button>
      {signIn.error ? (
        <Alert variant="destructive">
          <AlertDescription>{signIn.error.message}</AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}

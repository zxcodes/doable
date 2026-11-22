# Doable agent rules

## Project boundaries

- Read `CONTRACT.md` before changing the web, runtime, or storage boundary.
- Doable (`../doable`) is read-only. Read it there directly when you need a pattern or a file; copy borrowed files with `cp`, then edit the copy.
- Doable is the owner's other product and the reference for conventions the two share. When Doable's own docs don't settle a question about behaviour, states, status words, copy or interaction, read how Doable handles it (its `DESIGN.md`, its `AGENTS.md` and `apps/platform/app/features/tasks/`) and follow it without asking the owner, adapted to what Doable has; do not invent a different behaviour for something Doable already answers. Ask the owner only when Doable has no answer, or its answer needs something Doable lacks.
- Never copy, export or load the owner's browser cookies: no `state save`, `state load`, `--state` or cookie commands against his Brave. `state save` copies every site's cookies, not only Doable's; on 2026-11-21 the owner was signed out of all his Google accounts after agents loaded such copies into other browsers. Signed-in checks run in the owner's Brave itself (owner decision 2026-11-21): attach with `agent-browser --session <name> --cdp 9222`, open your own tab with `tab new http://127.0.0.1:3000/…`, work only in that tab, and close only that tab with `tab close`. Never navigate, reload or close his other tabs, never run a browser-wide `close`, and never visit any site except Doable's own origins: `127.0.0.1` and its local preview origin, and in production `https://doable.farmaan.dev` and `*.preview.doable.farmaan.dev`. GitHub's Authorize consent page for the Doable OAuth app is the owner's to click.
- Use `aws-hackathon` in `us-west-2` for Doable. Prefix resources with `doable`, and leave the workshop's resources (the `code-editor` stack and its CloudFront distribution) unchanged.
- The organisers terminate hackathon accounts for heavy use, and one more flagged account can shut down every team's. Never invoke a Bedrock model, and never launch EC2 instances or GPU compute of any kind. Models are reached only through credentials the owner supplies from outside AWS (his Claude subscription or pasted Claude token, his ChatGPT sign-in for Codex, and an optional OpenRouter key for dictation and read-aloud), never through AWS. Create, change, or delete an AWS resource only after the owner approves that change in the thread.

## Mock first

Every UI change or new user-facing feature starts with mocks, then the build:

1. Write a self-contained HTML file in the repo's ignored `.amp/mocks/` folder: the selected typeface, the app's
   tokens with a dark/light toggle, 2–4 variants side by side or behind a switcher, real copy and
   interactive states (empty, loading, error, many items).
2. Give the owner the `file://` path (open it in their browser when asked). Never publish mocks as
   hosted artifacts.
3. Build only the variant the owner picks.

## Code and UI

- Strict TypeScript checked by tsrs inside oxlint (`bun run check`; `bun run typecheck` alone
  is the fast `tsrs -b`), Zod at trust boundaries (reuse
  existing schemas; keep each boundary's strictness), Oxfmt/Oxlint, Hugeicons, feature-first
  folders, no barrel files or thin wrappers.
- No lint suppressions (`oxlint-disable`, `eslint-disable`) and no warnings: `bun run check`
  fails on either. Fix the code; if a rule is wrong for a context, scope it in `oxlint.config.ts`
  with a comment saying why.
- `DESIGN.md` is the binding visual contract. Primitives own appearance, consumers own placement;
  never restyle primitives or silence the `@shadcn/lint` rules. Use shadcn equivalents first
  (Card, Empty, Alert, Field).
- Copy: no decorative `...`/`…`; use the shared Spinner (Shimmer for transcript events); stable
  action labels; keep Queued and delivery failures visible.
- The composer stays clean: no notice, warning, error or action above, below or beside it
  unless it concerns the input being written right now and cannot live elsewhere (the queue,
  an attachment or dictation failure). App state goes to the sidebar, thread state to the
  transcript or thread header, delivery state to the message it belongs to. See `DESIGN.md`
  "Composer".

## TanStack routing and data (hard rule)

Changing this contract needs the owner's approval and an update here. Load the TanStack intent
skills (`bunx @tanstack/intent@latest list`) before editing routes or server functions.

- One `QueryClient` in `app/router.tsx` owns server data (`defaultPreload: "intent"`,
  `defaultPreloadStaleTime: 0`, SSR query integration). No router-level caching options on routes.
- Workspace loaders only warm the cache with `ensureQueryData(xQueryOptions())`; components read
  the same options. Never call server functions from those loaders. Query factories live with their
  feature. Side-effect public routes may call their server function with `preload: false`.
- Refresh by invalidating query keys; `router.invalidate()` only re-runs access gates, side-effect
  routes and error retries.
- `_authenticated.tsx` `beforeLoad` reads small cached access queries (session, compute access)
  and redirects only to sign in. Setup never gates a path; the sidebar checklist shows it. Its loader
  only starts non-blocking prefetches.
- Skeletons are immediate (`defaultPendingMs: 0`, `defaultPendingMinMs: 200`), every workspace
  route has a matching `pendingComponent`, pending components are not code-split, and nested
  layouts (Settings) keep their own `Suspense`. Never preserve inferred types by casting.

## React state

- Server data lives in loaders/React Query, never `useState` filled by an effect.
- Mutations own progress, results and errors; don't mirror them in local flags. Separate a failed
  write from a successful write whose refresh failed.
- Local state is for drafts, selections, overlays and browser resources. `useEffect` only
  synchronizes with external systems.

## Verification

Tests only check the case someone already thought of. Bugs are found by using the product, so
proof comes from exercising a change, and the suite stays a small guard on what must never
silently break.

- Every change: format, lint, affected TypeScript and `git diff --check`. Export or dependency changes add `bun run knip`; dependency or image changes add `bun run build`. Exercise the real app and say what you observed. Record whatever you could not verify.
- Keep regression tests for auth, secret and tenant isolation, persistence, concurrent or retried turns, and harness adapters against recorded frames. Assert observable results, not class names, markup snapshots, or mock interactions.
- Never create Git worktrees. Keep all writes inside this repository and run package manager commands from its root, once `package.json` exists.

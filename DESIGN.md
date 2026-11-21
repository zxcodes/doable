# Doable design system

Look A with Sidebar A, the owner's pick from `.amp/mocks/doable-workspace.html?look=a&side=day`, is the visual contract. Tokens live in `apps/platform/app/styles.css`; `tools/oxlint/doable-design.ts` and `@shadcn/lint` enforce this file.

## Principles

- Primitives (`app/components/ui/`) own appearance; consumers own placement. Never restyle a primitive from a feature; add a variant or size.
- One signal: orange is the send button, the active tab underline and the live revision's mark. Everything else is neutral, so generated apps stand out.
- Show state with a label and the status mark, never color alone. The preview stays visible while a turn works and after a failed change.
- Every pane defines empty, waking, working, failed, loading and published states at the same time.
- Unavailable actions stay visible but disabled with a "not available yet" title; never fake them.

## Theme

Each color is `light-dark(light, dark)` on `:root`. The theme follows the system; `.light` or `.dark` on `<html>` forces one. Never use `dark:` utilities for color.

| Token                                           | Use                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| `background` (canvas)                           | App canvas and sidebar                                              |
| `panel` / `card` / `popover`                    | Thread and workbench panels, menus                                  |
| `surface-sunken`                                | Subbars, sticky file headers, logs, selected tree row               |
| `foreground` (ink), `muted-foreground`, `faint` | Text, secondary text, metadata and line numbers                     |
| `border`                                        | Hairlines                                                           |
| `brand`, `brand-foreground`, `brand-text`       | Signal fill, text on it, signal-colored text (SHAs, modified files) |
| `success`, `destructive`, `destructive-soft`    | Added/ok, failure, failed outcome fill                              |
| `diff-add`, `diff-del`                          | Diff line fills                                                     |
| `sidebar-plate`, `sidebar-hover`                | Raised plate (New thread, current row), hover                       |

State fills (`bg-brand`, `bg-success`, `bg-destructive*`) are only allowed inside primitives.

## Type

Instrument Sans Variable for UI, JetBrains Mono Variable for code, both bundled from `@fontsource-variable` (OFL-1.1). Only these sizes exist:

`text-2xs` 11px · `xs` 12px · `ui` 13px · `sm` 14px · `bubble` 14.4px · `prose` 15px (assistant replies, 1.62) · `wordmark` 17px · `gate` 22px (sign-in cards) · `display` 28px · `code` 0.86em (mono inside running text and chips). Code views are 12px at `leading-code` (1.7).

## Geometry

- Radii: `rounded-mark` 4 (status mark), `control` 8 (buttons, rows, outcome), `code` 6, `preview` 10, `composer` / `bubble` / `panel` 14, `device` 24 (phone frame), plus `full` and `none`. Tailwind's `rounded-sm…3xl` are rejected.
- Widths: `sidebar` 16rem, `column` 42.5rem (transcript), `tree` 11.875rem, `bar` 3rem (thread bar and tab row height), `device-desktop` 51.25rem and `device-phone` 21.25rem (preview frames).
- Shadows: `shadow-panel`, `shadow-overlay` and `shadow-preview` carry their own hairline, so never add a border or ring with them. `shadow-hairline` outlines fields and outline buttons; `shadow-focus` is the focused composer edge.
- Use `gap`, never `space-x/y`. Hugeicons at `strokeWidth={1.75}`; controls own icon sizes.

## Status mark

`StatusMark` is Doable's checkbox: an empty box (not started, 55% opacity), a square walking round the box (working), ticked (published), crossed in the danger color (failed). It is always labelled. Sizes `sm` 12, default 14, `brand` 18 (wordmark), `lg` 20 (gate cards). Reduced motion parks the square in its first corner and stops the shimmer.

## Layout

Desktop: sidebar on the canvas, then two panels: the thread (transcript and composer) and the workbench. At 390px the sidebar becomes a full-width left sheet and the thread bar switches between the chat and the workbench.

### Sidebar A

Wordmark, the New thread plate with search beside it, projects grouped by day (Today, Yesterday, Earlier this week, Older) with a status mark, title and age, and footer rows for Connections and the owner. Search filters titles only.

### Thread

- Thread bar: title, status label, repository chip, overflow menu and the workbench toggle.
- User prompts are right-aligned bubbles; assistant replies are prose. The step trace collapses into a summary line ("Edited 2 files and ran the build"); while running it shows present-tense steps with Shimmer.
- Outcome card, one per finished turn: mark, "Published revision N" or "Revision N did not build", metadata on the right (build time, attempts), a detail line, the error block, and Try again / Show build log on failure. "Pushed <sha> to <repo>" appears only when trusted GitHub data supplies `githubCommit`; the runtime `gitSha` alone never implies a push.
- Delivery state (queued, failed to send) sits on the message it belongs to.

### Composer

The composer stays clean: placeholder, attach, the model chip and the signal send button (Stop while working). No notices around it unless they concern the input being written.

### Workbench

Tabs Preview, Files, Changes (with a count) and Logs, and the revision picker on the right. Each tab has a sunken subbar.

- Preview: desktop/phone toggle and open-in-new-tab; a notice row while the next revision builds or after a failure, with the live revision still shown.
- Files: the sandbox as it is now. A 190px tree (folder glyph, 14px indent, A/M badges in mono on the right) and the selected file in plain mono with faint line numbers; "Open this file on GitHub" only with a trusted URL.
- Changes: one sticky header per file with +/− counts; the first file is open, others collapse. Syntax highlighting, wrapped lines, unified by default with a split toggle, classic indicators, and add/delete fills. Failed builds say "From the failed build. Not published."
- Logs: the build log on the sunken surface, errors in the danger color, success in ok, with Copy.

### States

| State     | Thread                                | Workbench                                                                      |
| --------- | ------------------------------------- | ------------------------------------------------------------------------------ |
| Empty     | New thread prompt                     | "No files yet" / "No changes yet" empties                                      |
| Loading   | Skeleton rows                         | Skeletons                                                                      |
| Waking    | Working mark, "The sandbox is waking" | Waking empties                                                                 |
| Working   | Running trace, Stop                   | Live revision with a building notice; Changes says the revision is in progress |
| Failed    | Failed outcome with error and actions | Live revision kept; failed changes and logs                                    |
| Published | Published outcome                     | Everything for the selected revision                                           |

### Sign-in and blocked

A centered gate card on the canvas: the brand mark, a `gate` title, short copy, a full-width `gate` button. The blocked card names the account, explains the allowlist, links the public repository and offers Sign out.

## Controls

`Button` variants: `default` (ink fill: Try again), `outline` (hairline: Show build log), `ghost` (icon buttons, chips), `plate` (New thread), `signal` (send only). Sizes: `default`, `chip`, `row`, `gate`, `icon`, `icon-sm`. Tabs underline in the signal color. Copy uses stable labels and no decorative ellipses.

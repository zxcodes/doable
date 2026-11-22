---
name: Doable design system
direction: Plain hairline (pure neutral greys, monochrome accent, Capy density, half-pixel edges)
base: shadcn (radix)
fonts: [Geist Variable, Geist Mono Variable]
icons: hugeicons (stroke 1.75)
---

# Doable design system

This file is the binding visual contract: tokens, themes, type, surfaces, states, sizes and
component selection. The chat contract lives in `CONTRACT.md`. Tokens live in
`apps/platform/app/styles.css`, palettes in `components/theme-config.ts`, appearance in
`apps/platform/app/components/ui/*`. When a screen and this file disagree, the screen is wrong;
when a primitive and this file disagree, fix one of them in the same change.

## Principles

1. **One visual language.** Hover, selection, edges and focus look the same on every surface.
   Primitives own appearance; consumers own placement.
2. **One row anatomy.** Lists, settings, tool calls, menus, connections and apps share one
   row: leading mark, title, muted metadata, trailing meta, status, one action.
3. **State is form, not prose.** Status, progress and counts render as a glyph, ring, badge or
   meter with a word or accessible name. Color is never the only signal.
4. **One surface per panel.** Content sits on the panel tone, separated by hairlines. No card
   inside a card, no second outlined group inside a group.
5. **Quiet chrome, loud content.** Navigation and metadata are small and muted; titles,
   transcript and code carry contrast. The brand hue is an accent, never a fill for chrome.
6. **Every state is designed.** Loading, empty, error, running and done each have a defined look.

## Themes

Seven palettes, each with light and dark, set by `data-theme` on `<html>` (or on a gallery
preview) plus the `.dark`/`.light` class. `colorThemes` in `theme-config.ts` lists them (Plain
first in the Appearance swatches); the pre-hydration `themeScript` applies the stored palette and
mode on the first frame. Without a chosen palette both modes use `plain`; a chosen palette
applies in both modes. `THEME_COLORS` (the server-rendered `theme-color`) follows Plain.

| `data-theme`      | Character                             | Brand accent      |
| ----------------- | ------------------------------------- | ----------------- |
| `plain` (default) | Pure neutral greys, zero chroma       | Foreground (mono) |
| `graphite`        | Neutral grey, near-neutral dark steps | Indigo            |
| `ink`             | Blue-black                            | Foreground (mono) |
| `ember`           | Warm brown-black, warm paper          | Amber-orange      |
| `moss`            | Green-grey                            | Sage              |
| `paper`           | Cream; warm charcoal dark             | Ink-blue          |
| `mint`            | Cool grey-black                       | Mint              |

**Plain** is Doable's own identity: canvas `#efefef` / `#080808`,
panel `#ffffff` / `#111111`, sunken `#f6f6f6` / `#1a1a1a`, muted `#666666` / `#9a9a9a`, faint
`#8f8f8f` / `#6e6e6e`. Its brand is the foreground (as in Ink), so primary buttons, the send
button and the selection accent are near-black on light and near-white on dark, with
`brand-foreground` the opposite end (≥ 17:1); the focus ring is the foreground at 35%. Colour in
Plain comes only from status hues, so a state is the one coloured thing on screen. Light status
hues are Ink's darkened to ≥ 4.5:1 on the white panel; dark status hues are Ink's.

- A theme block defines the full palette (surfaces, text, brand, status, edge shadows); derived
  tokens (`card`, `sidebar-*`, `secondary`, `muted`, status aliases) are declared once in
  `:root` and follow the active palette. Themes never change geometry.
- Contrast on `panel`: muted text, status colors and `brand-foreground` on `brand` ≥ 4.5:1.
- `--theme-color` feeds the browser chrome.

## Tokens

Semantic tokens only. No palette colors, hex values, arbitrary colors or consumer `dark:`
patches.

### Surfaces and text

| Token                                                                      | Use                                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `background`                                                               | Canvas: behind the shell panel, sidebar, settings navigation             |
| `panel` / `card`                                                           | The shell panel, dialogs' content, cards, outlined groups                |
| `popover`                                                                  | Menus, popovers, sheets, dialogs, toasts, the message-actions pill       |
| `surface-sunken`                                                           | Wells: inputs, textareas, search, composer, code/output, owner bubble    |
| `plate`                                                                    | Selected row/item in a list (always with `shadow-plate`)                 |
| `track` / `thumb`                                                          | Segmented groups: recessed track and the selected thumb                  |
| `border`                                                                   | 1px hairline dividers inside a surface                                   |
| `foreground` / `muted-` / `faint-foreground`                               | Primary text / metadata, descriptions / placeholders, timestamps, labels |
| `brand` / `brand-foreground`                                               | Primary button, focus ring, selection, active underline                  |
| `ring`                                                                     | Focus (brand at 60% light, 70% dark)                                     |
| `success` `warning` `danger` `info` `pending` `progress` `working` `ready` | Status only                                                              |

`syntax-*` (keyword, string, number, function, type, comment, deleted) color code tokens only;
they derive from the status hues in `:root`, so every palette keeps its contrast. Mermaid
diagrams map `--pele-*` to the same tokens under `.pele`.

`accent`, `secondary`, `muted` and `surface-raised` remain for shadcn compatibility; new code
uses the hover and selection recipes below instead. Harness/provider colors
(`harness-*`, `google-*`) are for provider marks only, never for application state.

### Edges and elevation

Edges are half-pixel shadows (0.5px ring, 0.5px lit top line, tight drop). Each token carries
its own hairline: never add `border` or `ring-*` to a surface that has one of these, and never
outline a surface with `border`/`ring-1`.

| Token              | Use                                                              |
| ------------------ | ---------------------------------------------------------------- |
| `shadow-panel`     | Cards, outlined groups, the inset shell panel                    |
| `shadow-raised`    | Composer, floating cards                                         |
| `shadow-overlay`   | Menus, popovers, dialogs, sheets, toasts, tooltips               |
| `shadow-plate`     | Selected list item (1px inner ring)                              |
| `shadow-track`     | Segmented track                                                  |
| `shadow-thumb`     | Selected item in a track                                         |
| `shadow-highlight` | Outline and secondary buttons, picker triggers                   |
| `shadow-control`   | Primary (brand) button, with `bg-(image:--control-sheen)`        |
| `shadow-inset`     | Wells (inputs, textareas, search); `shadow-inset-hover` on hover |

Hairline dividers inside a surface use `border-border` 1px, preferably `divide-y divide-border`.

### Effects

- `--control-sheen` (top-lit gradient) belongs to the primary button only.
- `glass` (translucent panel, 20px blur, lit edge) is kept for controls over busy
  content; Doable has no wallpaper, so no current screen uses it.
- `[data-slot="shimmer"]` labels running transcript work; reduced motion shows plain muted text.
- No other gradients, glows, patterns or textures in the workspace.

## Interaction states

| State                            | Recipe                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Hover (rows, tabs, items, ghost) | `hover:bg-foreground/5 hover:text-foreground`; one hover for every component                                             |
| Hover (outline/secondary button) | `bg-foreground/10` (outline rests at `bg-foreground/6`)                                                                  |
| Selected / current in a list     | `bg-plate text-foreground shadow-plate` spanning the full row width                                                      |
| Selected in a segmented group    | Track `bg-track shadow-track rounded-lg p-[3px]`; item `rounded-thumb`, selected `bg-thumb shadow-thumb text-foreground` |
| Active tab without a track       | Chat tabs: the raised thumb (`bg-thumb shadow-thumb text-foreground`); inactive tabs flat with the shared hover          |
| Open popup trigger               | Keeps its hover fill while `aria-expanded` (`aria-haspopup` only)                                                        |
| Pressed                          | `motion-safe:active:scale-[0.98]` on buttons only, never on text links                                                   |
| Focus                            | `focus-visible:ring-2 ring-ring/50`; inset (`ring-inset`) on rows and tabs                                               |
| Disabled                         | `opacity-50`, `pointer-events-none`                                                                                      |
| Invalid                          | `aria-invalid:ring-2 ring-destructive/30`                                                                                |

Selection is never `bg-accent`, `bg-muted`, `bg-secondary`, `bg-surface-sunken`, a border, a
ring or bold text alone. Exceptions: the `line` Tabs variant (underline) where a page needs
underline tabs; checkboxes, radios and switches keep their checked visuals. No
hover underline on non-links; no layout-shifting hovers. Hover fills apply only on
hover-capable pointers where they would otherwise stick on touch.

## Type

| Role                                                     | Class                              |
| -------------------------------------------------------- | ---------------------------------- |
| Captions, timestamps, counts, kbd, badges, trailing meta | `text-xs` (12/16)                  |
| Dense rows: thread rows, tabs, chips, tool rows, menus   | `text-ui` (13/18, -0.01em)         |
| Body, forms, settings rows, row titles                   | `text-sm` (14/20, -0.01em)         |
| Transcript prose                                         | `text-base` (16) `leading-relaxed` |
| Section heading                                          | `text-sm font-medium`              |
| Dialog/settings title                                    | DialogTitle `size="lg"`            |

Body weight is 450. Numbers that align use `tabular-nums`; code, paths, hashes and commands use
the mono font. Micro sizes (thread times 11px)
exist only inside primitives; consumers use the scale above. No other sizes or arbitrary line
heights.

## Radius

| Class                     | Value | Use                                                        |
| ------------------------- | ----- | ---------------------------------------------------------- |
| `rounded-sm`              | 6px   | Badges, kbd, sidebar labels                                |
| `rounded-md`              | 8px   | Rows, menu items, tabs and segments, `xs` buttons          |
| `rounded-lg` / `control`  | 10px  | Buttons, inputs, pickers, tracks, the message-actions pill |
| `rounded-xl` / `panel`    | 14px  | Cards, outlined groups, menus, popovers, code blocks       |
| `rounded-2xl` / `surface` | 16px  | Shell panel, dialogs, sheets, composer                     |
| `rounded-full`            | —     | Avatars, status dots and rings, switches, progress         |

Buttons are rounded rectangles, never pills. Nested corners stay concentric (inner radius =
outer radius minus padding).

## Spacing and sizes

4px base. Row gaps `gap-2`/`gap-3`, section gaps `gap-6`; use `gap`, never `space-x/y`.

| Control                                     | Size                                                   |
| ------------------------------------------- | ------------------------------------------------------ |
| Rows, menu items, tabs (desktop)            | 28–32px                                                |
| Touch targets (below `md`)                  | ≥ 44px (`max-md:min-h-11`), built into every primitive |
| Button `xs` / `sm` / default / `lg`         | 24 / 32 / 36 / 40px                                    |
| Icon buttons `icon-xs` / `icon-sm` / `icon` | 24 / 32 / 36px                                         |
| Inputs, select triggers                     | 36px (`sm` 32px)                                       |
| Header (chat column, stage, sidebar brand)  | `--header-height`: 56px narrow, 52px from `md`         |
| Sidebar                                     | 272px (288px sheet on phones)                          |
| Icons                                       | 16px; 14px beside `text-xs`; 12px in `xs` controls     |

Hugeicons, `strokeWidth={1.75}`. Icons inside controls take the control's size; do not size them.

## Motion

| Kind                               | Timing                                           |
| ---------------------------------- | ------------------------------------------------ |
| Color, background, shadow, opacity | 150ms `ease-out` (the custom `--ease-out` curve) |
| Press                              | 75ms while active                                |
| Menus, popovers enter / exit       | 150ms / 100ms fade + zoom 95%                    |
| Dialogs enter / exit               | 200ms / 150ms                                    |
| Sheets                             | 250ms `ease-drawer`                              |

Every animation has a `motion-reduce`/`motion-safe` path. No bouncing or layout animation on hover.

## Component selection

Use the primitive; never a raw `<button>`, `<input>` or styled equivalent where one exists.

| Need                               | Primitive                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Primary action                     | `Button` default (brand, sheen, `shadow-control`)                                                            |
| Secondary action                   | `Button variant="outline"`                                                                                   |
| Anything that opens a menu or list | Looks like an outline button: `Button variant="outline"` as the trigger of dropdowns and model pickers       |
| Text entry                         | `Input`, `Textarea`, `InputGroup`: sunken wells                                                              |
| Search launcher                    | `Button variant="search"` (sunken)                                                                           |
| Toolbar/icon actions               | `Button variant="ghost"`; pressed toggles use `aria-pressed` (plate)                                         |
| Destructive                        | `Button variant="destructive"`; menu items `variant="destructive"`                                           |
| Links in prose                     | `Button variant="link" size="inline"` (the only underlines)                                                  |
| Segmented choice                   | `Tabs`/`TabsList variant="segmented"` or `ToggleGroup` (track + thumb)                                       |
| Row lists                          | `ItemGroup variant="surface"` + `Item`; `Item` selection via `data-selected`, `aria-pressed`, `aria-current` |
| Searchable pickers                 | `ResponsivePicker` + `Command` (popover on desktop, bottom sheet on phones)                                  |
| Keyboard hints                     | `Kbd` (raised keycap, the outline button's fill and edge); never hand-rolled spans                           |
| Status                             | `StatusBadge`; app status `SidebarStatusRing` (`StatusMark` outside the sidebar)                             |
| Empty, error, unavailable          | `Empty` (centered)                                                                                           |
| Callouts                           | `Alert` (unboxed row)                                                                                        |
| Forms                              | `Field`; `data-density="compact"` for settings                                                               |
| Panels                             | `Card` (`nav` for clickable overview cards)                                                                  |
| Overlays                           | `Dialog` (`settings`, `workspace`, `command` variants), `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`        |

New variants go into the primitive with a reason; consumers never restyle a primitive.

## Surfaces

- **Shell:** the sidebar sits on the canvas. Everything else is one inset panel
  (`SidebarInset`, 8px from the canvas edges, `rounded-2xl`, `shadow-panel`) holding the chat
  and, once opened, the stage beside it, separated by a hairline (see "App page"). Narrow
  screens: the panel is full-bleed, the sidebar is a sheet and a Chat / Preview toggle swaps the
  chat and the stage.
- **Inside a panel or dialog:** content sits on the panel tone. Group related rows in one
  outlined group (`ItemGroup variant="surface"`: `bg-card shadow-panel rounded-panel`, hairline
  dividers). Never a Card or second group inside a group, never a Card just for a title.
- **Wells** (`surface-sunken` + `shadow-inset`) are for things you type into or raw output.
- **Overlays** are `popover` + `shadow-overlay` + `rounded-xl` (`rounded-2xl` for dialogs and
  sheets). Tooltips are inverted (`bg-foreground text-background`, `rounded-md`).

## Component anatomy

### Row (Item)

`[media] [title + description] [meta] [status] [action] [chevron]`

- Media: 16px icon, provider/harness mark or 32px avatar; muted unless a brand mark.
- Title one line, truncates; description muted, one line, metadata joined by `·`.
- Trailing meta `text-xs` muted `tabular-nums`, aligned in a column.
- One contextual action; everything else in a single `⋯` menu.
- Rows in one column share one left edge and inset; a selected plate spans the full row.

### Status

- `StatusBadge`: glyph + word. Done/connected/passed: `CheckmarkCircle02Icon` success;
  failed/invalid: `AlertCircleIcon` danger; needs you/limited: `Alert02Icon` warning; running:
  `Spinner`; idle/unknown: dot + muted word. `fill` (tint `/12`) only in dense tables or when
  status is the row's point.
- App (thread) status vocabulary: Working, Needs you, Ready to review, Done, Failed, Limited,
  Not started; Starting shows as Working.
- A row shows status once.

### Status rings

`SidebarStatusRing` (sidebar rows) and `StatusMark` (transcript, workbench empties) draw one
ring vocabulary: 14px (16px touch), a 1.5px ring in `currentColor`, and a footprint that never
changes. The ring's colour and dash plus the mark inside carry the state, so colour is never the
only signal; every ring has an accessible label (or is decorative beside the same words).

| State           | Ring                                     | Mark             |
| --------------- | ---------------------------------------- | ---------------- |
| Working         | Dashed, `working`, turning (3.5s linear) | None             |
| Starting        | As Working                               | None             |
| Needs you       | `warning`                                | 5px dot, pulsing |
| Ready to review | `ready`                                  | 6px dot          |
| Done            | `faint-foreground`                       | 4px dot          |
| Failed          | `danger`                                 | Short bar        |
| Limited         | `warning`                                | Short bar        |
| Not started     | `faint-foreground` at 55% opacity        | None             |

Reduced motion stops the turn and the pulse; the dashed ring and the dot still read.
`StatusMark` sizes: `sm` 12px, default 14px, `lg` 20px. The brand never uses a status ring.

**Mark inside the ring (sidebar rows).** Given children, `SidebarStatusRing` frames the agent's
`HarnessMark` instead of drawing a dot or bar: a 22px circle (24px touch) around a 14px mark
(16px touch), Claude in its accent and Codex in `foreground`. The ring keeps the state's colour
and motion (Working dashed and turning); Limited is dotted, so it never reads as Ready by colour
alone. A race is `shape="pill"`: both marks (12px) in one pill-shaped ring with the race's status
(Working while either side works, then Failed, Limited, Ready, Not started); a pill that works
pulses instead of turning. The label names agent and state ("Claude Code · Working"; a race
names both sides). The ring sits on its own layer, so the mark never turns with it.

### Brand mark

`BrandMark` (`components/brand-mark.tsx`): a squircle tile in `foreground` with a lowercase d
cut out of it (an SVG luminance mask on a 32-unit grid: bowl r 5.1 with a 3.4 stroke, stem 3.4
wide). One colour, so it follows every palette and works inverted. 18px beside the wordmark in the
sidebar header, the signed-out shell (not-found, errors) and sign-in; art size on the sign-in
branding panel. `public/favicon.svg` draws the same geometry and follows the system colour scheme.
Always paired with visible or accessible "Doable" text.

### Page and section header

- Page header: title, one-line description, primary action on the title row. Header and
  content share one left edge and max width.
- Section header: `text-sm font-medium` label with optional count and trailing action, then
  the outlined group. Explanatory text goes in the description slot, once.

### Empty state

`Empty` centered horizontally and vertically: its container is a flex column that fills its
parent (`flex min-h-0 flex-1 flex-col`) with the `Empty` as a direct child; no sibling may steal
height (inactive tab panels must stay hidden). Big empties use `EmptyMedia
variant="illustration"` with `components/illustrations`; small ones `variant="icon"` (40px plate
tile). Title, one-line description, one primary action. Inside a group use `variant="outline"`.
Never a lone grey sentence.

### Loading

Skeleton geometry matches the loaded surface. A panel that cannot load says why in an `Empty`
with one recovery action. One status message per panel. Active UI work uses `Spinner`;
transcript events use the Shimmer label.

### Notice (Alert)

Leading icon or dot in the status color, then a muted `AlertDescription` (`text-ui`); an
optional action sits in the trailing column (`Button variant="link"`, `sm` or `inline`; dismiss
is a ghost icon button). No fill, border, radius or shadow. The stage's app-error row (see "Stage") is the
one place a notice is paired with a primary action: its buttons sit beside the `Alert`, not in it.

### Transcript

Column max 768px, centered. Owner messages: right-aligned sunken bubble. Assistant prose: no
bubble.

- **Tool group:** collapsed plain line (`text-sm` muted), `Ran 14 commands, read a file`, then
  `· 2 failed` in danger. Running groups shimmer. Step rows (`text-ui`): category icon, verb +
  mono target, trailing meta and duration `tabular-nums`, status glyph. Step details are
  labelled sunken blocks with copy buttons. A single tool collapses to one muted line.
- **Reasoning:** not shown; thinking blocks are not transcript content.
- **Running turn:** one row under the transcript for the whole turn. A breathing dot sits there
  until the reply starts streaming; from 10s after the turn started a `Working for 2m 10s`
  shimmer counts from its start until it ends. That is the turn's only live clock: running tool
  groups shimmer their sentence, not elapsed time.
- **Message actions:** a floating pill (`MessageActions`: `popover`, `shadow-overlay`,
  `rounded-lg`) on the message's top-right corner, revealed on hover and keyboard focus and
  kept while its menu is open; on touch it sits under the message, aligned with it. It holds
  one primary icon action (Edit on the owner's own messages, Copy on replies) and a `⋯` menu
  headed by the message timestamp plus turn meta (duration, tokens) when known, then the
  actions (Edit, Copy). Icon actions are ghost `icon-sm` buttons with tooltips.
- **Transcript cards** (`TranscriptCard`, one shell for all of them): `Card size="sm"`; line one
  is a 16px mark, the `text-sm font-medium` title (truncating) and a StatusBadge; line two is
  `text-xs` muted metadata joined with `·` and the one `xs` outline action, which stays on that
  line at every width while the metadata truncates. A longer explanation or a mutation error is a
  third `text-xs` line. Never a notice line beside a card for the same event.
  - **Repositories:** GitHub mark and owner/name linking to the verified public repository, with
    the pushed commit as metadata and a link to GitHub.
  - **Apps** the agent exposed: an app-window mark, the app's name, a "Live" success badge, then
    "Running in Preview" (or "Stopped" once the cached preview says it no longer runs, without
    the badge) and Open Preview. Never a port number.
- Cards sit inside the transcript item's gutter, never at the item's edge: items use
  `content-visibility: auto`, which clips a card's hairline there.

- **Notices** (resume, interruption, harness switch): one `text-ui` muted line with a 14px icon.
- **Markdown blocks:** code blocks are `CodeBlock` with the language (or fence title), Wrap and
  Copy in the header and highlighted source.

### Composer

- `InputGroup variant="composer"`: sunken fill, `shadow-raised`, `rounded-2xl`, textarea on
  top and toolbar below in the same surface.
- Placeholder teaches the keys and never reports connection state.
- **Nothing surrounds the composer.** No alert strip, banner, notice or action sits above,
  below or beside it. The only exceptions concern the input being written right now: the
  editable queue, attachment chips and their upload failures, and a dictation failure. Everything
  else has another home:
  - app state (setup, a sandbox that cannot start) is a sidebar row above the account menu;
  - thread state (provider limit, a stopped or failed turn)
    is the last transcript item, with its actions, and the derived status in the header and
    sidebar;
  - connection state (offline, reconnecting) is a glyph (`ConnectionGlyph`) in the thread
    header, with an accessible name and a popover with the sentence, never prose by the composer;
  - a message that failed or was refused, and a first message whose creation is unconfirmed,
    carries its own state and actions on its bubble (`MessageDeliveryNote`);
  - why Send is disabled is the send button's accessible description and a popover on press with
    the reason and its one fix (the button stays pressable, so touch can ask), never a strip;
  - input problems (an upload, a paste, an expired file, a refused command, dictation) are one
    destructive line inside the composer surface; the queue's own state is a line on its tray.
- Left toolbar: `+` attach menu. Right: one model trigger (three while a new app races Both), mic (only when dictation is
  configured), send (primary when sendable; Stop while a turn runs). Attachment chips sit above
  the textarea; sent attachments repeat as chips above the owner's bubble.
- Model menu: rows of mark + model name + one-line description; current model checked; effort
  as a segmented control at the bottom.

### Menus and command palette

Rows (28px, `text-ui`): 16px icon, label, inline muted description, trailing `Kbd` when one
exists; the focused row is the plate. Section labels `text-xs` muted. Search input without an
inner ring; `Esc` hint (`PickerEscHint`) trailing; `PickerKeyHints` footer on desktop pickers.

### Connections dialog

One `ItemGroup` row per agent, Claude Code above Codex: harness mark, name, and a meta line of
`StatusBadge` · plan (Claude Pro/Max, ChatGPT Plus/Pro). A disconnected Claude row reads "Not
connected · Using Doable's server token". The row's one action is Connect (Reconnect when the
token was rejected); a connected row has a `⋯` menu with Reconnect and the destructive Remove
connection, confirmed in an `AlertDialog`. Pasting a credential opens a `Field` under the group
(password `Input`, `FieldDescription` with the instruction, Cancel and a primary Connect); a value
of the wrong shape shows a destructive `Alert` and disables Connect. While saving, the row's
status reads "Checking the token" with the running badge. A rejected token keeps its row and
shows the reason in a destructive `Alert` below the group.

### App sidebar

- 272px on the canvas: the brand mark, "Search apps" and the sidebar toggle on top, then
  "New app", apps grouped by day, the account menu (appearance and Sign out) at the bottom. An
  off-canvas sheet on phones.
- App rows (`SidebarThreadRow`): single line, 32px (44px touch): `SidebarStatusRing` with the
  agent's mark inside (see "Status rings"), title (`text-ui`, truncates), then the relative time,
  or `SidebarThreadStatus` in its place: "Building" (`working`) while the agent works or the
  workspace starts, "Failed" (`danger`) when it failed. The current app is the plate.
- Search: label and placeholder "Search apps"; no match says "No apps match."; a failed load
  with no rows says "Apps unavailable".
- An active race is one row: both agents' marks in one pill ring with the race's status, named
  "Claude Code · …, Codex · …", the title with " · race", then Building, Failed or the newer
  side's time, linking to the race page. Archived race sides are never listed.
- Everywhere an app or race stands for itself beside its title (the app header, the race header,
  the recent-app cards) it shows the same ring as its row: `AgentStatusRing` (the agent's mark in
  its status ring) or `RaceStatusPill` (both marks in the race's pill), with the same names. Pure
  state marks (a race lane's own status at the end of its header, empties) keep the plain ring.

### Sign-in

The signed-out page: brand mark and "Doable", the heading and one line, then the outline GitHub
button. While reviewer mode is on, a compact "Reviewer sign-in" form follows: a muted `text-xs`
label between two `Separator` rules, Email and Password `Field`s (`Input`, labels above), and an
outline "Sign in as reviewer" button with the Spinner while it signs in. A failure is one
destructive `Alert` under the button ("Wrong email or password.", "Reviewer sign-in is closed.",
"Too many attempts. Wait a few seconds and try again."). Off, nothing of it renders.

### Reviewer accounts

- The account menu trigger's second line is the day's allowance instead of the email ("27 of 30
  messages left today", "No messages left today"); nothing is added near the composer.
- A send over the daily limit, or a start refused because another of the reviewer's apps is
  mid-turn, is the message's delivery note with the server's sentence (Retry where it can work).
- Connections: the dialog description reads "Reviewer accounts use the agents Doable provides."
  The Claude Code row reads "Not connected · Using Doable's server token" and the Codex row
  "Connected · Provided by Doable" (or "Not connected"), neither with an action.
- Ship stays in the header, inert, with the reason "Reviewer accounts can't ship to GitHub" (its
  tooltip, popover and accessible description).

### App page (Studio)

The stage is hidden by default: the chat fills the inset panel, its transcript and composer
centred at the transcript's 768px column. The chat's 52px header carries the agent's status ring (as its sidebar row), the app
title (`h1`, truncating), the connection glyph, the primary `xs` Ship button (icon only on
phones, "Ship" as its name; its reason is the accessible description, a tooltip and a popover on
press when Ship is unavailable), the `⋯` app menu (only when it has an item) and, last, the stage
toggle (ghost `icon-sm`, `PanelRight`, `aria-pressed`, tooltip "Show preview" /
"Hide preview"); a small success dot on it marks a running preview. There
is no tab bar. Open on desktop, the stage sits beside the chat in a resizable split, the stage at
45% by default, each side at least 360px. Phones: the same header is the top bar, with a Chat /
Preview toggle under it; Preview shows the stage in place of the chat, and Chat is the hidden
stage.

Whether the stage is open is kept per app for the session. It opens, to Preview:

- by itself, once per app per session on desktop, when the agent exposes the app while the owner
  watches (an exposed-app record arriving live, never one replayed when the page loads or
  reconnects); an open stage keeps its tab. Phones never switch by themselves: that would pull
  the owner out of the chat mid-turn;
- whenever the owner asks for it: the header toggle, Open Preview on an app card, or a link to
  the preview's origin in a reply.

Closing it is always respected: nothing else reopens it until the owner does. A hidden stage
reads nothing from the sandbox; its views poll only while it is open.

New-app page: a centred hero with no stage: "What are we building?", one muted line, the
composer, starter prompts that fill the draft (never send), and up to three recent apps. Its
model picker opens with a "Side by side" group: "Claude and Codex, side by side" (both marks
overlapping); chosen, the trigger shows both marks and "Both". Without ChatGPT it opens the
Connections dialog instead. Sending with Both starts a race and opens the race page.

Race picker (variant A of the race-models mock): with Both chosen the toolbar's one model
trigger becomes three, `[Both] · [Claude: model] vs [Codex: model]`, all ghost `sm` triggers
with the agent's mark. Both's list keeps the side-by-side row checked and offers "Claude only" /
"Codex only" under "One agent", which leave the race with that side's model. Each side trigger
opens that agent's own list and effort ("Claude's side", Codex's with Connect ChatGPT when
disconnected) and sets only that side. Each side keeps the model and effort last picked for it,
in or out of the race (a single-agent pick becomes its side's); defaults are Claude's "default"
and Codex's catalog default. Accessible names say whose race model each trigger chooses. Under
40rem the side triggers fold into Both's sheet as an "Each side" group whose rows show that
side's list in the same sheet (its first row, "Both" with a back arrow, returns to Both's list),
and Both's name lists both sides' models. The model trigger stays
mounted whether or not Both is chosen, so closing any of these lists returns focus to it.

### Race page

Layout A of the race mock, at `/race/$raceId`:

- **Header** (the app header): the race's pill (as its sidebar row), the title, a muted "Claude vs Codex"
  (hidden on phones), the outline `xs` "Keep both" once both sides finished a turn, and a `⋯`
  menu that opens either side as a normal app page.
- **Prompt strip:** one muted `text-ui` line under a hairline, truncating: the first prompt in
  quotes, or `Then: “…”` for the newest follow-up.
- **Lanes:** two equal panel cards (`bg-card shadow-panel rounded-panel`) on the canvas with a
  10px gap. Each has a 44px header (agent mark, agent name, the model as a ghost `xs` button
  opening that agent's model list for this side's next follow-up, also applied to a prompt
  already queued on that side unless it has started; the race page keeps the picks for voice
  mode too, status ring),
  one 32px
  step line (the live step from the turn's tool activity, shimmering, or "Working"; then
  "Worked for 1m 48s · 7 files", "Turn failed · worked 1m 05s", "Stopped after …", "Message not
  sent" with Retry; "· Queued" while a prompt waits), the preview filling the rest (the
  workbench frame; "Starting workspace" with the compact start checklist while the sandbox
  starts; "Building the app" shimmer while a turn runs without a running app; the "No preview
  yet" Empty otherwise; the stage's app-error row with this side's Fix it above it), and a
  footer: ghost `xs` Chat (a drawer over the preview with that side's transcript, read-only),
  Open in new tab, then Stop while it works or the primary `xs` "Keep this one" once a turn has
  finished.
- **Composer:** the shared composer, placeholder "Ask both for a change. Keep one when you're
  sure.", with a muted "Sends to both" and both marks in place of the model picker (each side
  sends with its lane's model: the one picked on its header, else its latest turn's). Send posts the message to both through each side's chat action; Stop
  interrupts both; the queue tray edits or removes the queued prompt on both.
- **Phones:** a Claude / Codex segmented switch under the header shows one lane at a time.
- Keep this one stops the other side if it runs, ends the race and opens the kept app's page;
  Keep both opens the side the phone switch shows. A failed settle toasts.

### Stage

One 52px bar: a segmented `TabsList` for Preview, Code, Changes (with count) and Terminal; on
the right, on the Preview tab once the app runs, the live host pill, Reload (Spinner while
fetching), the desktop/phone toggle and Open in new tab. Ship lives in the chat header, so it is
reachable with the stage closed. Tab labels collapse to icons in narrow stages. Each tab has exactly one of:
content, a matching Skeleton, or an Empty naming the reason and one action; while the sandbox
starts every tab shows "Starting workspace". A skeleton shows only before a view has any data: a
refetch, a failed poll or a paused read never swaps shown content (or the preview frame) for a
skeleton or an error. With no running app, Preview is one stable Empty: "No preview yet", "Ask
Claude to build or run the app. It opens here when it’s ready." The tab, open file, diff layout
and device persist per app for the session.

- **App error:** while the runtime reports a dev-server error, the Preview tab shows one row
  above the frame (or above its Empty), ruled off like the stage's other sub-bars: a
  destructive `Alert` with `AlertCircleIcon`, "The app hit an error" (`font-medium`, foreground)
  over the summary in mono `text-xs`, truncating with the full line in `title`; then, outside
  the `Alert`, the primary `xs` "Fix it" (`MagicWand01Icon`) and a ghost `xs` "Details" that
  switches to Terminal. Fix it is the row's point, so it is a primary button rather than a
  notice link. It sends a normal message (the composer's send, current model and effort) with
  the error and the end of the terminal log; while that send or a turn runs it reads "Fixing"
  with a Spinner and is disabled, and when a message cannot be sent it stays pressable but
  inert with the reason as tooltip and description, like Ship. The row goes when the error
  clears (the app recovers or a turn starts). While the error is current a danger dot marks the
  Terminal tab, the header's stage toggle and the phones' Preview toggle, each with "app
  error" in its accessible name. Nothing is added around the composer.

### Voice

`VoiceOrb` (`features/voice/components/voice-orb.tsx`) is voice mode's orb; dictation keeps the
composer's plain mic. It is the one exception to "no glows":
a WebGL flame sphere with no shell, ported from the approved mock, as `Button variant="orb"`
(round, no fill; hover brightens the orb). No card or container around it.

- **States:** idle (cool blue-violet, breathing), listening (follows the live voice: loudness,
  pitch and three bands from a `VoiceMeter` on the recorder's stream), transcribing (a one-second
  spin-up, then calm), sending (calm while the flames turn to the agent's colours over 2s; no
  ring or outline in any state), building (the agent's colours, pulsing: Claude warm, Codex silver, Both
  intertwined), error (a short red flicker, then dim red).
- **Sizes:** `hero` 176px (224px from `md`); `compact` the 32px icon-button footprint (44px touch
  target). The canvas overhangs the button so the glow reaches the page; layout never moves.
- **Palettes:** the flames keep their own colours. The glow reads the orb's tokens: its outer tail
  leans toward `--brand`, and on light pages a soft glow in the page's
  `--foreground` sits behind the flames so they read as emitted light without a hard disc.
- **Cost and access:** pauses while the tab is hidden or the orb is off screen, drops resolution
  after three seconds under 45fps, and shows a still soft gradient without WebGL. A new canvas
  fades in on its first drawn frame (never a blank or white frame). An unmounted orb keeps its
  canvas and GL context for 2s, and the next orb of the same size continues it mid-motion (the
  pending screen, then the app, when the first sentence opens it); otherwise the context is freed.
  A lost context is not restored: that orb shows the still gradient and is never handed over. Reduced motion slows flow and spin to about a third, shrinks the swell
  and holds the error flash steady. Its accessible name follows the state ("Talk to Doable",
  "Stop listening").
- **Hands-free stop** (`voice-activity.ts`): speech is 250ms over max(0.14, noise floor + 0.1)
  loudness; recording stops after 1.3s of silence once speech was heard, ends as "no speech" when
  nothing is said for 8s, and stops at the recorder's 119s limit.

### Voice mode

Half duplex, from the approved mock (`.amp/mocks/doable-voice-mode.html`): speech-to-text is the
dictation endpoint, the builder is the app's own agent through the normal send, queue and stream.

- **Entry:** the voice mode toggle top right of the new-app page, shown only when dictation is
  configured and the browser can record and has Web Audio (without it nothing hears the owner
  stop talking), off by default and kept in this browser
  (`doable-voice-mode`). On, the hero and composer give way to the free-floating orb, with the
  composer's own model picker in the bottom row until the first sentence. That sentence creates
  the app with the picker's agent and model (Both starts a race; the page keeps the choice while
  the toggle flips) and opens it
  with `?voice=true`; `/p/$projectId?voice=true` and `/race/$raceId?voice=true` render voice mode
  in place of the transcript or lanes from the same queries and stream, under the app header.
  "End voice mode" drops the param and turns the toggle off; "Type instead" only drops the param
  (on the new-app page both turn it off). Where voice cannot run (no speech-to-text key, recorder
  or Web Audio) the headline says "Voice needs a microphone and speech-to-text", the orb is
  disabled and Type instead stays; it never shows a "Listening" it cannot do.
- **Toggle:** `VoiceModeToggle`, `Button variant="voice" size="sm"`, the one pill-shaped button: a
  20px mini orb (`OrbMark`), then "Voice" (off) or "Voice on" (on); `aria-pressed`, and the
  visible words are its accessible name. Turning it on blurs it so focus goes to the orb (Space
  then pauses listening, not the toggle). Off, the mini orb turns slowly in the idle colours with a breathing highlight; on, it
  turns faster in the listening colours and the pill gets a soft `--brand` glow. It presses to
  0.97. The mini orb is CSS, not a second `VoiceOrb`: the orb is a button of its own and its one
  parked GL context belongs to the hero orb. Reduced motion holds it still.
- **Layout:** `VoiceStage`, slots of fixed height so the orb never moves: the hero orb (176px,
  224px from `md`, shrinking to 26svh / 30svh on short screens), `mt-4` (`mt-6` from `md`) to a
  two-line `text-xs` muted headline slot (`aria-live`), `mt-2` to the caption stream (176px,
  152px on phones, also shrinking with height; max 600px wide), `mt-4` (`mt-6`) to the controls:
  Try again or Stop when they apply beside the outline "End voice mode", then "Read replies
  aloud" (`Switch`) and a ghost `sm` "Type instead". On phones the new-app picker takes its own
  row under those, below the fixed layout. A screen too short for it all scrolls (centred while it
  fits) rather than clipping. The pending screen (`VoiceSkeleton`) is the same stage, inert, with
  the real controls and an orb that continues the previous page's; it keeps that page's look only
  when a sentence was going out to the app it opens (else idle), and focus on the orb carries
  over to the live view's orb. Only the headline and captions wait.
- **Loop:** listening (the orb follows a `VoiceMeter` on the recorder's stream; "Listening", no
  partial words), hands-free stop after silence, transcribing ("Got it", the orb's spin), the
  sentence fades in as the owner's line and goes out as a normal message (the orb turns to the agent's colours),
  then building in the agent's colours ("Claude is working", shimmering; the agent's name while
  reply text streams). When the turn ends it listens again. It never listens while a message is
  in flight or failed, a turn runs, the sandbox starts, the stream is down, a reply is read aloud
  or the preview is open, and never in a background tab. The microphone opens again by itself if
  a start overlapped an unsettled one; after 10s of that it says "The microphone didn't start"
  with Try again. A page opened straight into voice mode, or a browser that keeps audio suspended,
  says "Tap the orb to start" until a gesture lets audio run.
- **Half duplex while recording:** a reply that starts being read aloud, or the preview opening,
  drops the recording (never sent). A turn that starts mid-recording lets it finish and the
  sentence queues. A tab sent to the background (or opened there) pauses the loop, dropping any
  recording ("Paused. Tap the orb to resume"), even while the agent works; neither the turn
  ending nor coming back resumes it by itself.
- **Held sentence:** a sentence that arrives when nothing can take it (the connection dropped
  mid-recording) stays as the owner's line with "Not sent yet" and Discard, the headline "Not
  sent yet. Waiting for the connection" (or "Try again to send it"), and a primary Try again (also
  the orb and Space). Nothing else drops it: only sending it or Discard. End voice mode or Type
  instead with a held sentence asks "Discard the unsent sentence?" (Keep it / Discard and leave).
- **Captions:** the whole conversation (up to 400 lines), newest last, as one pair in `text-base leading-relaxed`
  (max 520px): the owner's sentence `font-medium` muted, as the prompt; reply text regular in
  `foreground` (word by word as it streams, Markdown flattened to plain words),
  each tool step as one quiet `text-ui` row (the step's icon and verb + mono target, shimmering
  while it runs, a tick once done), "Stopped" / "Turn failed" / "Provider limit reached", and
  "Queued “…”" while a prompt waits. A question the agent asks (AskUserQuestion) is a `text-base`
  line with the question and its options ("Which style? Modern, Rustic or Minimal?"), to answer
  aloud; its checklist (TodoWrite) is one quiet row, "Step 2 of 5: …", the newest replacing the
  older. Older lines fade (0.5, 0.26, 0.12; the owner's lines more slowly: 1, 0.5, 0.25) and, once the space is full, glide up under a top fade. The stream scrolls inside its fixed slot (wheel, touch, and the keys once focused: a focusable "Conversation" log with a focus ring, where Space scrolls rather than pausing); it follows new lines while at the bottom, stays put once the owner scrolls up, and follows again back at the bottom. Scrolled up, every line is at full strength and the top fade narrows. A race
  labels each line Claude or Codex and interleaves both by time. Delivery failures sit under the
  owner's line with the transcript's own note, Retry and Discard.
- **Controls:** tapping the orb or Space (outside a field or control; the orb itself counts)
  pauses or resumes, retries a failure or sends a held sentence; paused
  shows the idle orb and "Paused. Tap the orb to resume". Stop appears only while a turn runs and
  uses the normal interrupt. Failures never pass silently: "I didn't catch that" (no speech in
  8s, or an empty transcript), "The microphone is blocked. Allow it for this site, or type
  instead.", "Couldn't write that down", each with a primary Try again; the orb flickers red for
  the last two. A conversation that is unavailable, or a Stop that failed, is the headline (a
  race names the side) whenever the microphone is not live; it never covers "Listening" or "Got
  it"; "Connecting" is only a stream that is coming back. The orb's accessible
  name is what pressing it does: Start listening, Pause listening, Resume listening or Try again.
- **Preview card:** once the agent exposed an app and its preview answers, a 216px card floats
  right of the orb (a race puts Claude's left): a live, scaled, inert iframe of the running
  preview, a success dot, the app name and "Tap to open". Phones show it as a bottom row. Tapping
  it opens the real preview (`LivePreview`) in the `workspace` dialog, or an 88% bottom sheet on
  phones. A short spoken request ("show me the app", "open the preview") opens it instead of
  sending; in a race it opens the side it names ("show me Codex's app"), else the newest exposed
  app; with no exposed app it goes to the agent. Listening pauses while the preview is open
  ("Paused while the preview is open") and resumes when it closes. Card thumbnails are live
  cross-origin frames, so their sound cannot be muted from Doable.
- **Read replies aloud:** off by default, kept in this browser. A natural voice
  (`POST /api/voice/speech`, OpenRouter text-to-speech on the dictation key) reads each reply of a
  turn this page watched run, sentence by sentence as it streams (a page that opens or
  reconnects mid-turn starts from what arrives next), and a question the agent asks
  (not steps, plans, outcomes, code blocks or link targets, never replayed history). Each
  sentence's audio is fetched while the one before plays, and they play in order. A race lets one
  side's reply finish before the other speaks and starts each reply with "Claude." or "Codex.".
  Stop, pause, End, Type instead and turning it off cancel playback and pending fetches at once
  and silence the rest of the running turn. Listening waits until 250ms after the last sentence
  ends, so the microphone never hears the speaker; a sentence whose audio stalls is skipped after a generous
  limit. Without the endpoint (no key), or when a sentence's audio fails, the browser's best
  English voice reads instead; when that happens, or the browser blocks audio, the headline says
  "Reading aloud with the browser's voice" while it speaks ("Today's read-aloud allowance is used
  up. Reading with the browser's voice" once the daily allowance is spent). Blocked audio stays on
  the browser's voice, fetching nothing, until a tap or key on the page unlocks playback.
- **Screen readers:** the captions stay quiet (`role="log"`, `aria-live="off"`) so streamed words
  are not read one by one; each finished reply is announced once in a polite live region.
- Reduced motion drops the line and word animations; the orb follows its own reduced path.

### Toasts

Sonner, top-right on desktop and top-center on phones, offset below the header so a
toast never covers the composer or header controls. Status icon and one line. Errors that need
action stay inline.

## Copy

- The user-facing noun is **app**: one chat with its sandbox, preview and workbench. Code,
  routes and data keep their internal names (thread, project, task); copy says "New app",
  "Search apps", "your apps".
- No decorative `...`/`…` in Doable-authored labels, placeholders or progress text.
- Sentence case. Buttons say what happens; labels stay stable while work runs (add a Spinner).
- One explanation per surface; no paragraph walls in dialogs or panels.
- Times are human (`2 min ago`, `Oct 24, 21:32`) with the exact value in `title`.

## Mobile and desktop parity

Same icons, marks and labels on both; only layout differs. Nothing overflows horizontally at
375px: long titles truncate, row meta wraps below, tab strips scroll. Hover-revealed actions
are always visible on touch.

## Enforcement and exceptions

`bun run check` runs Oxfmt, Oxlint and typecheck. Design rules enforced by lint:

- `@shadcn/lint` (errors): `no-raw-colors`, `no-arbitrary-values` (consumers: layout and
  motion only), `no-inline-styles`, `no-unknown-classes`, `require-static-classes`,
  `no-restyle` (controls deny height/size overrides; notices are placement-only).
- `doable-design/classes`: no `space-x/y`; no consumer `dark:` patches; no descendant
  restyles; no `border`/`ring` beside `shadow-panel`/`shadow-float`; status fills and borders
  (`bg-success`, `border-danger`, …) only inside primitives; notice actions are link or ghost
  icon buttons.
- `doable-design/icons`: Hugeicons `strokeWidth={1.75}`; no icon size inside controls.
- `doable-design/copy`: no decorative ellipses.

Primitives (`components/ui`) are exempt from `no-restyle` and `no-arbitrary-values`; that is
where micro sizes and tints live. An exception needs a concrete reason, the smallest scope and a
comment pointing to this file. Never silence a rule page-wide.

## Verification

Inspect every changed screen in a real browser at 1440px, 390px and 375px, in light and dark
and at least Plain plus one other theme, with long labels, empty, loading and error states,
open overlays, hover, focus and selected states. No class-name or markup-snapshot tests.

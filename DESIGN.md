---
name: Doable design system
direction: Graphite hairline (neutral graphite, Capy density, half-pixel edges)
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
2. **One row anatomy.** Lists, settings, tool calls, menus, connections and threads share one
   row: leading mark, title, muted metadata, trailing meta, status, one action.
3. **State is form, not prose.** Status, progress and counts render as a glyph, ring, badge or
   meter with a word or accessible name. Color is never the only signal.
4. **One surface per panel.** Content sits on the panel tone, separated by hairlines. No card
   inside a card, no second outlined group inside a group.
5. **Quiet chrome, loud content.** Navigation and metadata are small and muted; titles,
   transcript and code carry contrast. The brand hue is an accent, never a fill for chrome.
6. **Every state is designed.** Loading, empty, error, running and done each have a defined look.

## Themes

Six palettes, each with light and dark, set by `data-theme` on `<html>` (or on a gallery
preview) plus the `.dark`/`.light` class. `colorThemes` in `theme-config.ts` lists them; the
pre-hydration `themeScript` applies the stored palette and mode on the first frame. Without a
chosen palette, dark mode uses `mint` and light mode uses `graphite`; a chosen palette applies in
both modes.

| `data-theme`               | Character                             | Brand accent      |
| -------------------------- | ------------------------------------- | ----------------- |
| `graphite` (light default) | Neutral grey, near-neutral dark steps | Indigo            |
| `ink`                      | Blue-black                            | Foreground (mono) |
| `ember`                    | Warm brown-black, warm paper          | Amber-orange      |
| `moss`                     | Green-grey                            | Sage              |
| `paper`                    | Cream; warm charcoal dark             | Ink-blue          |
| `mint` (dark default)      | Cool grey-black                       | Mint              |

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
| `brand` / `brand-foreground`                                               | Primary button, focus ring, selection, active underline, working ring    |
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
- `glass` (translucent panel, 20px blur, lit edge) is only for controls over the new-chat
  wallpaper (`Button variant="glass"`, `InputGroup surface="glass"`, notices).
- `scroll-fade-x` fades the edges of horizontally scrolling strips (sidebar filter tabs, thread
  tab bar); nothing fades when everything fits.
- `[data-slot="shimmer"]` labels running transcript work; reduced motion shows plain muted text.
- No other gradients, glows, patterns or textures in the workspace (the new-chat wallpaper
  owns its own art and grain).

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
ring or bold text alone. Exceptions: the `line` Tabs variant and `SidebarTabs` (underline) where
a page needs underline tabs; checkboxes, radios and switches keep their checked visuals. No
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
the mono font. Micro sizes (sidebar project labels 10.5px, thread times 11px, PR chips 10.5px)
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
| Header (tab bar, dock, sidebar brand)       | `--header-height`: 56px narrow, 52px from `md`         |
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

| Need                               | Primitive                                                                                                                           |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Primary action                     | `Button` default (brand, sheen, `shadow-control`)                                                                                   |
| Secondary action                   | `Button variant="outline"`                                                                                                          |
| Anything that opens a menu or list | Looks like an outline button: `SelectTrigger`, or `Button variant="outline"` as the trigger of dropdowns, project and model pickers |
| Text entry                         | `Input`, `Textarea`, `InputGroup`: sunken wells                                                                                     |
| Search launcher                    | `Button variant="search"` (sunken)                                                                                                  |
| Toolbar/icon actions               | `Button variant="ghost"`; pressed toggles use `aria-pressed` (plate)                                                                |
| Destructive                        | `Button variant="destructive"`; menu items `variant="destructive"`                                                                  |
| Links in prose                     | `Button variant="link" size="inline"` (the only underlines)                                                                         |
| Segmented choice                   | `Tabs`/`TabsList variant="segmented"` or `ToggleGroup` (track + thumb)                                                              |
| Row lists                          | `ItemGroup variant="surface"` + `Item`; `Item` selection via `data-selected`, `aria-pressed`, `aria-current`                        |
| Searchable pickers                 | `ResponsivePicker` + `Command` (popover on desktop, bottom sheet on phones)                                                         |
| Keyboard hints                     | `Kbd` (raised keycap, the outline button's fill and edge); never hand-rolled spans                                                  |
| Status                             | `StatusBadge`; thread status `SidebarStatusGrid`                                                                                    |
| Empty, error, unavailable          | `Empty` (centered)                                                                                                                  |
| Callouts                           | `Alert` (unboxed row)                                                                                                               |
| Forms                              | `Field`; `data-density="compact"` for settings                                                                                      |
| Panels                             | `Card` (`nav` for clickable overview cards)                                                                                         |
| Overlays                           | `Dialog` (`settings`, `workspace`, `command` variants), `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`                               |

New variants go into the primitive with a reason; consumers never restyle a primitive.

## Surfaces

- **Shell:** the sidebar sits on the canvas. Everything else is one inset panel
  (`SidebarInset`, 8px from the canvas edges, `rounded-2xl`, `shadow-panel`) holding the tab
  bar, conversation and workspace dock. The open dock is a region inside that panel, separated
  by a hairline. Narrow screens: the panel is full-bleed; sidebar and dock are sheets.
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
- Thread status vocabulary: Working, Needs you, Ready to review, Done, Failed, Limited.
- A row shows status once.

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

Leading icon or dot in the status color, title `text-sm font-medium`, muted description,
optional `AlertAction` (`Button variant="link"`, `sm` or `inline`; dismiss is a ghost icon
button). No fill, border, radius or shadow.

### Transcript

Column max 768px, centered. Owner messages: right-aligned sunken bubble. Assistant prose: no
bubble.

- **Tool group:** collapsed plain line (`text-sm` muted), `Ran 14 commands, read a file`, then
  `· 2 failed` in danger. Running groups shimmer. Step rows (`text-ui`): category icon, verb +
  mono target, trailing meta and duration `tabular-nums`, status glyph. Step details are
  labelled sunken blocks with copy buttons. A single tool collapses to one muted line.
- **Reasoning:** `Thought for 4s` (or `Thinking` shimmer) with chevron; expands into muted text
  behind a 1px left rule.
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

- **Notices** (resume, interruption, harness switch): one `text-ui` muted line with a 14px icon.
- **Markdown blocks:** code blocks are `CodeBlock` with the language (or fence title), Wrap and
  Copy in the header and highlighted source. A Mermaid block adds a `Preview | Code`
  ToggleGroup (`xs`) and Expand; it shows code with a `Writing diagram` shimmer until its fence
  closes, and a failed diagram shows its reason above the source. GitHub alerts are a 2px
  status-colored rule with an icon title over neutral text; `<details>` is a chevron
  Collapsible; tables carry a Copy as Markdown/CSV menu; math is native MathML.

### Composer

Behavior per `docs/PLAN.md` (What exists → Composer) and T3 Code.

- `InputGroup variant="composer"`: sunken fill, `shadow-raised`, `rounded-2xl`, textarea on
  top and toolbar below in the same surface; glass over the wallpaper.
- Placeholder teaches the keys and never reports connection state.
- **Nothing surrounds the composer.** No alert strip, banner, notice or action sits above,
  below or beside it. The only exceptions concern the input being written right now: the
  editable queue, attachment chips and their upload failures, and a dictation failure. Everything
  else has another home:
  - app state (a new version, skill updates, setup, billing that blocks work, a platform pause)
    is a sidebar row above the account menu; a new account's billing stays the setup step;
  - thread state (provider limit, out of credits, suspended, sleeping, a failed thread command)
    is the last transcript item, with its actions, and the derived status in the header and
    sidebar;
  - connection state (offline, reconnecting) is a glyph in the thread header and the new-thread
    bar, with an accessible name and a popover with the sentence, never prose by the composer;
  - a message that failed or was refused, and a first message whose creation is unconfirmed,
    carries its own state and actions on its bubble (`MessageDeliveryNote`);
  - why Send is disabled is the send button's accessible description and a popover on press with
    the reason and its one fix (the button stays pressable, so touch can ask), never a strip;
  - input problems (an upload, a paste, an expired file, a refused command, dictation) are one
    destructive line inside the composer surface; the queue's own state is a line on its tray.
- Left toolbar: `+` attach menu, then labelled chips for active modes. Right: one model trigger,
  context ring, mic, send (primary when sendable; Stop while a turn runs).
- Model menu: rows of mark + model name + one-line description; current model checked; effort
  as a segmented control at the bottom.

### Menus and command palette

Rows (28px, `text-ui`): 16px icon, label, inline muted description, trailing `Kbd` when one
exists; the focused row is the plate. Section labels `text-xs` muted. Search input without an
inner ring; `Esc` hint (`PickerEscHint`) trailing; `PickerKeyHints` footer on desktop pickers.
Tabs inside a palette (`CommandTabs`) are a track.

### Thread sidebar

- 272px on the canvas. Filter tabs (`SidebarTabs`): text tabs on a hairline, the selected one
  underlined in brand, counts in faint `tabular-nums`; the strip scrolls with `scroll-fade-x`,
  never wraps.
- Project headers (`SidebarProjectLabel`): mono uppercase 10.5px faint label with a hairline to
  the edge; actions reveal on hover/focus, always shown on touch.
- Thread rows (`SidebarThreadRow`): single line, 32px (44px touch): `SidebarStatusGrid`, title
  (`text-ui`, truncates), optional PR chip, relative time that yields to row actions on hover.
  The current thread is the plate. Children share one continuous vertical connector centred
  under the parent's status grid, with a branch to each child's grid and a rounded end at the last
  child; child rows are indented so their plate and hover start right of the connector.
  An unread thread's title is semibold (`SidebarThreadTitle unread`): an attribute of the row,
  never a second status mark.
  Mark all as read is one icon action after the filter tabs while anything is unread.
- Status grid: a 3×3 pixel grid, 14px (16px touch), whose footprint never changes; only cell
  opacity animates. Working: a short snake circles the edge (working). Needs you: lit centre,
  pulsing plus (warning). Ready to review: lit frame (ready). Done: a check (faint). Failed: an
  X (danger). Limited: a full block (warning). Archiving/restoring: rows fall/rise (faint).
  Reduced motion keeps a resting frame that still shows the state; always with an accessible
  label.
- PR chip: `#123`, 10.5px, an inset 0.5px `currentColor` ring, tinted by state: passing
  (success), failing (danger), pending (warning), merged (ready). Implemented in a primitive.

### Thread bar

One row: tabs (`TabsClosableTrigger`, raised thumb when active) and `+` on the left; on the right only
the PR chip, a single `⋯` thread menu and the workspace toggle. No pseudo-tab for a new thread;
with no open tabs the bar draws no rule.

### Workspace dock

Tabs (`TabsList variant="workspace"`) for Files, Changes, Terminal, Preview. Each tab has
exactly one of: content, a matching Skeleton, or an Empty naming the reason and one action.

### Toasts

Sonner, top-right on desktop and top-center on phones, offset below the tab bar/header so a
toast never covers the composer or header controls. Status icon and one line. Errors that need
action stay inline. Another thread's finish, failure, limit or question is the thread title over
its push line, with Open thread; at most two at once, closed when that thread opens. Archive
offers Undo for six seconds. The install invitation shows once: closing, timing out or acting on it
ends it.

## Copy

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
and at least Graphite plus one other theme, with long labels, empty, loading and error states,
open overlays, hover, focus and selected states. No class-name or markup-snapshot tests.

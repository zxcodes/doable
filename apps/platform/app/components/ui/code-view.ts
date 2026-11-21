import type { FileOptions } from "@pierre/diffs";
import type { CodeViewReactOptions } from "@pierre/diffs/react";

/**
 * Look A presentation for Pierre's code and diff views (DESIGN.md "Files" and "Changes"):
 * JetBrains Mono at 12px on the panel, faint line numbers, and the add/delete fills. Document
 * tokens inherit into Pierre's shadow root; the `unsafe` layer is the last one it applies.
 */
const unsafeCSS = `
  :host {
    color-scheme: inherit;
    --diffs-font-family: var(--font-code);
    --diffs-header-font-family: var(--font-ui);
    --diffs-font-size: 12px;
    --diffs-line-height: 20.4px;
    --diffs-light-bg: var(--panel);
    --diffs-dark-bg: var(--panel);
    --diffs-fg-number-override: var(--faint);
    --diffs-bg-separator-override: var(--sunken);
  }
  [data-line-type="change-addition"]:where([data-line], [data-column-number], [data-gutter-buffer], [data-no-newline]) {
    --diffs-computed-diff-line-bg: var(--add);
  }
  [data-line-type="change-deletion"]:where([data-line], [data-column-number], [data-gutter-buffer], [data-no-newline]) {
    --diffs-computed-diff-line-bg: var(--del);
  }
  [data-line-type="change-addition"][data-column-number],
  [data-line-type="change-deletion"][data-column-number] { color: var(--faint); }
  [data-separator-content], [data-expand-button] { color: var(--faint); }
`;

const theme = { light: "pierre-light", dark: "pierre-dark" } as const;

export const sourceViewOptions = {
  theme,
  unsafeCSS,
  disableFileHeader: true,
  overflow: "scroll",
} satisfies FileOptions<undefined, undefined>;

export const diffViewOptions = {
  theme,
  unsafeCSS,
  diffIndicators: "classic",
  overflow: "wrap",
  stickyHeaders: true,
  layout: { gap: 8, paddingTop: 8, paddingBottom: 8 },
} satisfies CodeViewReactOptions<undefined, undefined>;

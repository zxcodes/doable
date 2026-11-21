import { ArrowDown01Icon, File01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
import type { FileTreeOptions } from "@pierre/trees";

// Pierre owns navigation and virtualization. This preset owns the workspace tree's
// presentation, including the folder glyph missing from its built-in icon slots.
const [file, folder, chevron] = [File01Icon, Folder01Icon, ArrowDown01Icon].map((icon) =>
  icon
    .map(
      ([tag, attributes]) =>
        `<${tag} ${Object.entries(attributes)
          .filter(([key]) => key !== "key")
          .map(
            ([key, value]) =>
              `${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}="${key === "strokeWidth" ? 1.75 : value}"`,
          )
          .join(" ")}/>`,
    )
    .join(""),
);
const folderMask = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">${folder}</svg>`)}")`;

export const workspaceTreeAppearance = {
  // Look A rows are 28px (DESIGN.md "Files").
  itemHeight: 28,
  icons: {
    set: "none",
    colored: false,
    spriteSheet: `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true"><symbol id="workspace-file" viewBox="0 0 24 24" fill="none">${file}</symbol><symbol id="workspace-chevron" viewBox="0 0 24 24" fill="none">${chevron}</symbol></svg>`,
    remap: {
      "file-tree-icon-chevron": {
        name: "workspace-chevron",
        width: 14,
        height: 14,
        viewBox: "0 0 24 24",
      },
      "file-tree-icon-file": {
        name: "workspace-file",
        width: 14,
        height: 14,
        viewBox: "0 0 24 24",
      },
    },
  },
  // The pinned tree has no folder slot or token API for these; keep the shadow-DOM adaptation
  // here, not in consuming feature components. Document tokens inherit into the shadow root.
  unsafeCSS: `
    :host {
      --trees-bg-override: var(--panel);
      --trees-fg-override: var(--ink);
      --trees-fg-muted-override: var(--faint);
      --trees-selected-bg-override: var(--sunken);
      --trees-selected-fg-override: var(--ink);
      --trees-font-family-override: var(--font-ui);
      color-scheme: inherit;
      --trees-font-size-override: 12.5px;
      --trees-font-weight-semibold-override: 550;
      --trees-git-added-color-override: var(--ok);
      --trees-git-modified-color-override: var(--signal-text);
      --trees-git-deleted-color-override: var(--danger);
      --trees-border-radius-override: var(--radius-control);
      /* The tree sits in a 190px column (DESIGN.md "Files"): no inline padding or action lane. */
      --trees-padding-inline-override: 0px;
      --trees-action-lane-width-override: 0px;
      --trees-git-lane-width-override: 8px;
      --trees-item-margin-x-override: 0px;
      --trees-gap-override: 7px;
      --trees-scrollbar-gutter-override: 0px;
      --trees-level-gap-override: 6px;
    }
    [data-item-section="icon"] { color: var(--faint); width: auto; }
    [data-item-section="icon"] > svg { flex: none; width: 14px; height: 14px; }
    [data-item-type="folder"] > [data-item-section="icon"]::after {
      content: ""; display: block; width: 14px; height: 14px; flex: none;
      background: currentColor; mask: ${folderMask} center / contain no-repeat;
    }
    /* Look A shows a folder glyph without a disclosure chevron; rows indent 14px per level, as in the mock. */
    [data-item-type="folder"] > [data-item-section="icon"] > svg { display: none; }
    [data-item-section="decoration"] { display: none; }
    [data-item-type="folder"] > [data-item-section="git"] { visibility: hidden; }
    [data-item-section="content"] { flex: 1; }
    [data-item-section="git"] { font: 500 11px var(--font-code); }
    [data-item-git-status] > [data-item-section="content"],
    [data-item-git-status] > [data-item-section="icon"] > svg { color: var(--ink); }
    [aria-selected="true"] > [data-item-section="content"] { font-weight: 550; }
  `,
} satisfies Pick<FileTreeOptions, "itemHeight" | "icons" | "unsafeCSS">;

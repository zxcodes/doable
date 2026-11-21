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
  // Rows are 28px for a mouse and 44px for touch (DESIGN.md touch targets). The tree takes
  // its row height once at creation; spreading this preset reads the pointer at that time.
  get itemHeight() {
    return globalThis.matchMedia?.("(pointer: coarse)").matches ? 44 : 28;
  },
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
  // The pinned tree has no folder slot or separate label/status color override.
  // Keep this shadow-DOM adaptation here, not in consuming feature components.
  unsafeCSS: `
    [data-item-section="icon"] { color: var(--muted-foreground); width: auto; }
    [data-item-section="icon"] > svg { flex: none; width: 14px; height: 14px; }
    [data-item-type="folder"] > [data-item-section="icon"]::after {
      content: ""; display: block; width: 14px; height: 14px; flex: none;
      background: currentColor; mask: ${folderMask} center / contain no-repeat;
    }
    [data-item-type="file"] > [data-item-section="icon"] { margin-inline-start: 14px; }
    [data-item-git-status] > [data-item-section="content"],
    [data-item-git-status] > [data-item-section="icon"] > svg { color: var(--muted-foreground); }
    [aria-selected="true"] > [data-item-section="content"] { color: var(--foreground); }
    [aria-selected="true"] { box-shadow: var(--plate-shadow); }
  `,
} satisfies Pick<FileTreeOptions, "itemHeight" | "icons" | "unsafeCSS">;

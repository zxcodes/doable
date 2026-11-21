import { useEffect } from "react";

/** The part of the layout viewport the reader can actually see, in layout-viewport pixels. */
export type ViewportFrame = {
  /** Visible height: the shell's height. */
  height: number;
  /** Distance from the layout viewport's top edge to the visible top edge. */
  top: number;
  /** Layout-viewport space hidden below the visible area (the keyboard). */
  keyboardInset: number;
};

/**
 * Maps the visual viewport onto the layout viewport that `position: fixed` uses.
 *
 * iOS (Safari tab, standalone PWA, every WKWebView browser) ignores
 * `interactive-widget=resizes-content`: the keyboard shrinks only the visual viewport and the
 * browser decides on its own how far to scroll the document and how far to pan the visual
 * viewport inside the layout viewport. A fixed shell at `offsetTop` with the visual height
 * covers exactly the visible rectangle whatever that split is. Android Chrome resizes the
 * layout viewport instead, so the frame is the whole layout viewport there.
 *
 * Out-of-range readings are clamped: rubber-band overscroll reports a negative `offsetTop`,
 * and iOS 26 can leave a stale `offsetTop` after the keyboard closes while the height has
 * already recovered; neither may push the shell outside the layout viewport. While the
 * reader pinch-zooms, the shell keeps the layout viewport rather than chasing the zoom.
 */
export function viewportFrame(input: {
  layoutHeight: number;
  height: number;
  offsetTop: number;
  scale: number;
}): ViewportFrame {
  const layoutHeight = Math.max(0, input.layoutHeight);
  if (input.scale > 1.01 || input.height <= 0) {
    return { height: layoutHeight, top: 0, keyboardInset: 0 };
  }
  const height = Math.min(input.height, layoutHeight);
  const top = Math.min(Math.max(0, input.offsetTop), layoutHeight - height);
  return { height, top, keyboardInset: layoutHeight - height - top };
}

/**
 * Mirrors the visual viewport into root CSS variables for the fixed app shell
 * (`h-app-viewport`) and bottom sheets, so the composer sits directly above the keyboard.
 *
 * - `--app-viewport-height`: visible height (the shell's height).
 * - `--app-viewport-top`: the shell's fixed `top`.
 * - `--keyboard-inset`: space hidden below the visible area, for overlays fixed to the bottom.
 */
export function useVisualViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let frame = 0;
    const write = () => {
      frame = 0;
      const { height, top, keyboardInset } = viewportFrame({
        layoutHeight: root.clientHeight,
        height: viewport.height,
        offsetTop: viewport.offsetTop,
        scale: viewport.scale,
      });
      root.style.setProperty("--app-viewport-height", `${height}px`);
      root.style.setProperty("--app-viewport-top", `${top}px`);
      root.style.setProperty("--keyboard-inset", `${keyboardInset}px`);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(write);
    };
    // The shell never scrolls the document, but iOS scrolls it to reveal a focused field and
    // can leave it (and the visual viewport pan) displaced after the keyboard closes. Once
    // focus has left every field, return the document to the top and re-measure.
    const settle = () => {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        const editing =
          active instanceof HTMLElement &&
          (active.isContentEditable || active.matches("input, textarea, select"));
        if (editing) return;
        if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
        schedule();
      });
    };
    write();
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    // Desktop browser zoom resizes the layout viewport without a reliable visual viewport
    // resize event in Chromium; without this the shell kept its pre-zoom height until reload.
    window.addEventListener("resize", schedule);
    document.addEventListener("focusout", settle);
    return () => {
      window.removeEventListener("resize", schedule);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      document.removeEventListener("focusout", settle);
      if (frame) cancelAnimationFrame(frame);
      root.style.removeProperty("--app-viewport-height");
      root.style.removeProperty("--app-viewport-top");
      root.style.removeProperty("--keyboard-inset");
    };
  }, []);
}

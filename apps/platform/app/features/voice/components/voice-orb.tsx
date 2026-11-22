import { useLayoutEffect, useRef } from "react";

import { Button } from "@/components/ui/button";

import {
  OrbMotion,
  silentVoice,
  type OrbAgent,
  type OrbState,
  type OrbSurface,
  type Rgb,
} from "../orb-motion";
import { OrbPool } from "../orb-pool";
import { FrameRateGuard, OrbRenderer, type OrbGeometry } from "../orb-renderer";
import type { VoiceMeter } from "../voice-meter";

/**
 * The mock's two views. The canvas is larger than the button so the glow can bleed past it;
 * styles.css sizes it at 1 / radius of the button (DESIGN.md "Voice").
 */
const GEOMETRY = {
  hero: { radius: 320 / 540, scale: 1, steps: 30, swell: 1 },
  compact: { radius: 36 / 52, scale: 0.72, steps: 16, swell: 0.6 },
} satisfies Record<string, OrbGeometry>;

type OrbSize = keyof typeof GEOMETRY;

const LABELS: Record<OrbState, string> = {
  idle: "Talk to Doable",
  listening: "Stop listening",
  transcribing: "Writing it down",
  sending: "Sending",
  building: "Building",
  error: "Talk to Doable",
};

/**
 * One orb's canvas, GL context and motion. It outlives its component for a moment, so the next
 * orb of the same size (the pending screen, then the app, when the first sentence opens it) takes
 * it over mid-motion instead of starting a new context with a blank frame.
 */
type OrbStage = {
  size: OrbSize;
  canvas: HTMLCanvasElement;
  renderer: OrbRenderer;
  motion: OrbMotion;
  guard: FrameRateGuard;
  /** What it last showed, for a pending screen that holds it. */
  last: { state: OrbState; agent: OrbAgent } | null;
  /** It was sending a sentence when released: the page that sentence opens continues it. */
  carries: boolean;
  /** It had focus when released: the next live orb takes it. */
  focused: boolean;
  /** Its context was lost; a restored context has none of its program, so it never draws again. */
  dead: boolean;
};

function disposeStage(stage: OrbStage) {
  stage.canvas.remove();
  stage.renderer.dispose();
}

const pool = new OrbPool<OrbStage>({
  dispose: disposeStage,
  alive: (stage) => !stage.dead && !stage.renderer.lost(),
  keepMs: 2000,
});

/** A new orb of this size; null without WebGL. */
function createStage(size: OrbSize): OrbStage | null {
  const canvas = document.createElement("canvas");
  canvas.dataset.slot = "voice-orb-canvas";
  canvas.dataset.size = size;
  canvas.setAttribute("aria-hidden", "true");
  const renderer = OrbRenderer.create(canvas, GEOMETRY[size]);
  if (!renderer) return null;
  return {
    size,
    canvas,
    renderer,
    motion: new OrbMotion(),
    guard: new FrameRateGuard(),
    last: null,
    carries: false,
    focused: false,
    dead: false,
  };
}

let colorProbe: CanvasRenderingContext2D | null | undefined;

/** A CSS colour (any syntax the browser knows, oklch included) as 0 to 1 sRGB channels. */
function cssColor(value: string, fallback: Rgb): Rgb {
  colorProbe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!colorProbe || !value) return fallback;
  colorProbe.clearRect(0, 0, 1, 1);
  colorProbe.fillStyle = "#000";
  colorProbe.fillStyle = value;
  colorProbe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = colorProbe.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

/** The palette under the orb, from its own tokens (a gallery preview can carry its own theme). */
function readSurface(element: Element): OrbSurface {
  const style = getComputedStyle(element);
  const panel = cssColor(style.getPropertyValue("--panel").trim(), [0.07, 0.07, 0.07]);
  return {
    light: 0.299 * panel[0] + 0.587 * panel[1] + 0.114 * panel[2] > 0.5,
    foreground: cssColor(style.getPropertyValue("--foreground").trim(), [0.95, 0.95, 0.95]),
    accent: cssColor(style.getPropertyValue("--brand").trim(), [0.95, 0.95, 0.95]),
  };
}

/**
 * Doable's voice orb: a WebGL flame sphere that breathes when idle, follows the live voice while
 * listening, spins up while transcribing, turns to the agent's colours while sending and pulses in
 * them while building. It is a button: the caller owns what pressing it does. The canvas fades in
 * on its first drawn frame, and the next orb of the same size continues it (see `OrbStage`).
 */
export function VoiceOrb({
  size = "hero",
  state,
  agent = "claude",
  meter,
  label = LABELS[state],
  disabled,
  hold = false,
  onClick,
}: {
  /** `hero` 176px (224px from `md`); `compact` the 32px icon-button footprint. */
  size?: OrbSize;
  state: OrbState;
  /** Whose colours Sending and Building take; Both intertwines Claude's and Codex's. */
  agent?: OrbAgent;
  /** The live microphone while listening; without one the orb listens to silence. */
  meter?: VoiceMeter | null;
  /** The accessible name; defaults to the state's ("Talk to Doable", "Stop listening"). */
  label?: string;
  disabled?: boolean;
  /** Keeps showing what the orb it continues showed (a pending screen between two voice views). */
  hold?: boolean;
  onClick?: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const slot = useRef<HTMLSpanElement>(null);
  const live = useRef({ state, agent, meter, hold });
  useLayoutEffect(() => {
    live.current = { state, agent, meter, hold };
  });

  // The render loop is an external system: WebGL, animation frames, visibility and theme. A layout
  // effect, so a continued orb is back on the page, drawn, before the browser paints.
  useLayoutEffect(() => {
    const host = button.current;
    const place = slot.current;
    if (!host || !place) return;
    const stage = pool.take(size) ?? createStage(size);
    if (!stage) {
      host.dataset.fallback = "";
      return () => delete host.dataset.fallback;
    }
    const { canvas, renderer, motion, guard } = stage;
    place.append(canvas);
    // A pending screen holds only a sentence on its way to the page it opens; anything else (an
    // orb from another app or state) would be stale there, so it shows its own idle state.
    if (live.current.hold && !stage.carries) stage.last = null;
    // The orb had focus on the page before (the owner tapped or pressed Space on it): keep it.
    if (!live.current.hold && stage.focused) {
      stage.focused = false;
      const active = document.activeElement;
      if (!host.disabled && (!active || active === document.body))
        host.focus({ preventScroll: true });
    }
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let surface = readSurface(host);
    let frame = 0;
    let last = 0;
    let onScreen = true;
    let ready = "ready" in canvas.dataset;
    const paint = (dt: number) => {
      const current = live.current;
      if (!current.hold) {
        if (!stage.last) stage.last = { state: current.state, agent: current.agent };
        stage.last.state = current.state;
        stage.last.agent = current.agent;
      }
      const shown = (current.hold && stage.last) || current;
      const uniforms = motion.step(dt, {
        state: shown.state,
        agent: shown.agent,
        voice: shown.state === "listening" ? (current.meter?.read() ?? silentVoice) : silentVoice,
        reducedMotion: reducedMotion.matches,
        surface,
      });
      renderer.draw(uniforms);
    };
    const draw = (timestamp: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.05, last ? (timestamp - last) / 1000 : 0.016);
      last = timestamp;
      if (guard.tick(timestamp, renderer)) renderer.resize();
      paint(dt);
      // Shown only once it has drawn: a new canvas fades in instead of flashing blank.
      if (ready) return;
      ready = true;
      canvas.dataset.ready = "";
    };
    const run = () => {
      const visible = !document.hidden && onScreen && !stage.dead;
      if (visible && !frame) {
        last = 0;
        guard.reset();
        frame = requestAnimationFrame(draw);
      } else if (!visible && frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };
    const sized = new ResizeObserver(() => renderer.resize());
    sized.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      run();
    });
    seen.observe(host);
    // Palette and mode live on <html> (class and data-theme); a gallery may set them nearer.
    const themed = new MutationObserver(() => {
      surface = readSurface(host);
    });
    themed.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });
    // A lost context is not restored (no preventDefault): the orb shows its still fallback, and
    // the pool frees it instead of handing an empty canvas to the next page.
    const onLost = () => {
      stage.dead = true;
      host.dataset.fallback = "";
      run();
    };
    canvas.addEventListener("webglcontextlost", onLost);
    document.addEventListener("visibilitychange", run);
    renderer.resize();
    // A continued orb draws its next frame now, so the page never paints it empty.
    if (ready) paint(0.016);
    run();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", run);
      canvas.removeEventListener("webglcontextlost", onLost);
      sized.disconnect();
      seen.disconnect();
      themed.disconnect();
      if (!live.current.hold) {
        stage.carries = live.current.state === "sending";
        stage.focused = document.activeElement === host;
      }
      pool.park(stage);
      delete host.dataset.fallback;
    };
  }, [size]);

  return (
    <Button
      ref={button}
      type="button"
      variant="orb"
      size={size === "hero" ? "orb" : "icon-compact"}
      aria-label={label}
      data-state={state}
      data-agent={agent}
      disabled={disabled}
      onClick={onClick}
    >
      <span ref={slot} data-slot="voice-orb-stage" aria-hidden />
      <span data-slot="voice-orb-fallback" aria-hidden />
    </Button>
  );
}

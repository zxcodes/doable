import { useEffect, useLayoutEffect, useRef } from "react";

import { Button } from "@/components/ui/button";

import {
  OrbMotion,
  silentVoice,
  type OrbAgent,
  type OrbState,
  type OrbSurface,
  type Rgb,
} from "../orb-motion";
import { FrameRateGuard, OrbRenderer, type OrbGeometry } from "../orb-renderer";
import type { VoiceMeter } from "../voice-meter";

/**
 * The mock's two views. The canvas is larger than the button so the glow can bleed past it;
 * styles.css sizes it at 1 / radius of the button (DESIGN.md "Voice").
 */
const GEOMETRY = {
  hero: { radius: 320 / 540, scale: 1, steps: 30, swell: 1, ring: 1 },
  compact: { radius: 36 / 52, scale: 0.72, steps: 16, swell: 0.6, ring: 0 },
} satisfies Record<string, OrbGeometry>;

const LABELS: Record<OrbState, string> = {
  idle: "Talk to Doable",
  listening: "Stop listening",
  transcribing: "Writing it down",
  sending: "Sending",
  building: "Building",
  error: "Talk to Doable",
};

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
 * listening, spins up while transcribing, runs a ring while sending and takes the agent's colours
 * while building. It is a button: the caller owns what pressing it does.
 */
export function VoiceOrb({
  size = "hero",
  state,
  agent = "claude",
  meter,
  label = LABELS[state],
  disabled,
  onClick,
}: {
  /** `hero` 176px (224px from `md`); `compact` the 32px icon-button footprint. */
  size?: "hero" | "compact";
  state: OrbState;
  /** Whose colours Sending and Building take; Both intertwines Claude's and Codex's. */
  agent?: OrbAgent;
  /** The live microphone while listening; without one the orb listens to silence. */
  meter?: VoiceMeter | null;
  /** The accessible name; defaults to the state's ("Talk to Doable", "Stop listening"). */
  label?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ state, agent, meter });
  useLayoutEffect(() => {
    live.current = { state, agent, meter };
  });

  // The render loop is an external system: WebGL, animation frames, visibility and theme.
  useEffect(() => {
    const element = canvas.current;
    const host = button.current;
    if (!element || !host) return;
    const renderer = OrbRenderer.create(element, GEOMETRY[size]);
    if (!renderer) {
      host.dataset.fallback = "";
      return () => delete host.dataset.fallback;
    }
    const motion = new OrbMotion();
    const guard = new FrameRateGuard();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let surface = readSurface(host);
    let frame = 0;
    let last = 0;
    let onScreen = true;
    let lost = false;
    const draw = (timestamp: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.05, last ? (timestamp - last) / 1000 : 0.016);
      last = timestamp;
      const current = live.current;
      const uniforms = motion.step(dt, {
        state: current.state,
        agent: current.agent,
        voice: current.state === "listening" ? (current.meter?.read() ?? silentVoice) : silentVoice,
        reducedMotion: reducedMotion.matches,
        surface,
      });
      if (guard.tick(timestamp, renderer)) renderer.resize();
      renderer.draw(uniforms);
    };
    const run = () => {
      const visible = !document.hidden && onScreen && !lost;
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
    sized.observe(element);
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
    const onLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      host.dataset.fallback = "";
      run();
    };
    element.addEventListener("webglcontextlost", onLost);
    document.addEventListener("visibilitychange", run);
    renderer.resize();
    run();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", run);
      element.removeEventListener("webglcontextlost", onLost);
      sized.disconnect();
      seen.disconnect();
      themed.disconnect();
      renderer.dispose();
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
      <canvas ref={canvas} data-slot="voice-orb-canvas" data-size={size} aria-hidden />
      <span data-slot="voice-orb-fallback" aria-hidden />
    </Button>
  );
}

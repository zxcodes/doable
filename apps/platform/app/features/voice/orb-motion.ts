/**
 * The voice orb's motion: per-state targets eased toward each frame, ported from the approved
 * mock (.amp/mocks/doable-orb.html). Pure, so the renderer only uploads what this computes.
 */

export type OrbState = "idle" | "listening" | "transcribing" | "sending" | "building" | "error";
export type OrbAgent = "claude" | "codex" | "both";
export type Rgb = readonly [number, number, number];

/** One reading of the microphone: loudness, spectral pitch and three bands, all 0 to 1. */
export type VoiceFrame = {
  loud: number;
  pitch: number;
  bands: Rgb;
  speaking: boolean;
};

export const silentVoice: VoiceFrame = { loud: 0, pitch: 0.5, bands: [0, 0, 0], speaking: false };

/** The page the orb sits on, read from the active palette's tokens. */
export type OrbSurface = {
  light: boolean;
  /** `--foreground`: the ring, and the light page's soft dark glow. */
  foreground: Rgb;
  /** `--brand`: the halo's outer tail leans toward it so the glow belongs to the palette. */
  accent: Rgb;
};

/** How long Sending runs its ring before the send goes out. */
export const ORB_SENDING_MS = 2000;

type Palette = readonly [Rgb, Rgb, Rgb];

// Emission colours before tone mapping. The flames keep their own colours in every palette.
const PALETTES = {
  idle: [
    [0.05, 0.72, 1.0],
    [0.2, 0.3, 1.0],
    [0.58, 0.24, 1.0],
  ],
  listening: [
    [0.04, 0.86, 1.0],
    [0.3, 0.24, 1.0],
    [1.0, 0.14, 0.74],
  ],
  claude: [
    [1.25, 0.46, 0.2],
    [1.2, 0.3, 0.26],
    [1.25, 0.78, 0.32],
  ],
  codex: [
    [0.5, 0.58, 0.74],
    [0.3, 0.38, 0.56],
    [0.66, 0.66, 0.7],
  ],
  both: [
    [1.2, 0.4, 0.14],
    [0.52, 0.66, 0.86],
    [1.05, 0.56, 0.22],
  ],
  red: [
    [1.0, 0.16, 0.1],
    [1.0, 0.3, 0.16],
    [0.86, 0.08, 0.3],
  ],
  dimred: [
    [0.5, 0.22, 0.22],
    [0.42, 0.24, 0.28],
    [0.44, 0.18, 0.26],
  ],
} satisfies Record<string, Palette>;

const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const mixPalette = (a: Palette, b: Palette, t: number): Palette => [
  mix3(a[0], b[0], t),
  mix3(a[1], b[1], t),
  mix3(a[2], b[2], t),
];
const luminance = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

function hueRotate([r, g, b]: Rgb, degrees: number): Rgb {
  const a = (degrees * Math.PI) / 180;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  return [
    Math.max(
      0,
      r * (0.213 + cs * 0.787 - sn * 0.213) +
        g * (0.715 - cs * 0.715 - sn * 0.715) +
        b * (0.072 - cs * 0.072 + sn * 0.928),
    ),
    Math.max(
      0,
      r * (0.213 - cs * 0.213 + sn * 0.143) +
        g * (0.715 + cs * 0.285 + sn * 0.14) +
        b * (0.072 - cs * 0.072 - sn * 0.283),
    ),
    Math.max(
      0,
      r * (0.213 - cs * 0.213 - sn * 0.787) +
        g * (0.715 - cs * 0.715 + sn * 0.715) +
        b * (0.072 + cs * 0.928 + sn * 0.072),
    ),
  ];
}

const flicker = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

/** What the shader draws in one frame. */
export type OrbUniforms = {
  flow: number;
  spin: number;
  twist: number;
  energy: number;
  extent: number;
  swell: number;
  light: number;
  ring: number;
  progress: number;
  c0: Rgb;
  c1: Rgb;
  c2: Rgb;
  glow: Rgb;
  glowTail: Rgb;
  ink: Rgb;
  inkAlpha: number;
  ringColor: Rgb;
  bands: Rgb;
};

export type OrbFrameInput = {
  state: OrbState;
  agent: OrbAgent;
  voice: VoiceFrame;
  reducedMotion: boolean;
  surface: OrbSurface;
};

// How far the halo's outer tail leans toward the palette accent, and how dark the light page's
// glow behind the flames gets at its centre.
const TAIL_ACCENT = 0.3;
const INK_GLOW = 0.34;

/** Eases every uniform toward the current state's targets, frame by frame (the mock's update). */
export class OrbMotion {
  private readonly eased = new Map<string, number>();
  private state: OrbState | undefined;
  private stateAt = 0;
  private now = 0;
  private flow = 0;
  private spin = 0;

  private ease(key: string, target: number, dt: number, up: number, down = up) {
    const current = this.eased.get(key) ?? target;
    const tau = target > current ? up : down;
    const next = current + (target - current) * (1 - Math.exp(-dt / tau));
    this.eased.set(key, next);
    return next;
  }

  private easeRgb(key: string, target: Rgb, dt: number, tau: number): Rgb {
    return [
      this.ease(`${key}0`, target[0], dt, tau),
      this.ease(`${key}1`, target[1], dt, tau),
      this.ease(`${key}2`, target[2], dt, tau),
    ];
  }

  /** Seconds since the orb entered its current state. */
  elapsed() {
    return this.now - this.stateAt;
  }

  step(dt: number, input: OrbFrameInput): OrbUniforms {
    this.now += dt;
    if (input.state !== this.state) {
      this.state = input.state;
      this.stateAt = this.now;
    }
    const st = this.elapsed();
    const rm = input.reducedMotion;
    const slow = rm ? 0.35 : 1;
    const voice = input.state === "listening" ? input.voice : silentVoice;
    const loud = this.ease("loud", voice.loud, dt, 0.045, 0.26);
    const pitch = this.ease("pitch", voice.loud > 0.05 ? voice.pitch : 0.5, dt, 0.12, 0.5);
    const bands: Rgb = [
      this.ease("b0", voice.bands[0], dt, 0.05, 0.3),
      this.ease("b1", voice.bands[1], dt, 0.05, 0.3),
      this.ease("b2", voice.bands[2], dt, 0.05, 0.3),
    ];

    const breathe = Math.sin(this.now * 1.15 * slow);
    let energy = 0.3;
    let flowSpeed = 0.16;
    let spinSpeed = 0.07;
    let twist = 0.7;
    let extent = 0.72;
    let swell = 0;
    let hue = 0;
    let ring = 0;
    let progress = 0;
    let palette: Palette = PALETTES.idle;
    const agentPalette = PALETTES[input.agent];
    switch (input.state) {
      case "idle":
        energy = 0.56 + 0.08 * breathe;
        swell = 0.3 + 0.3 * breathe;
        extent = 0.92 + 0.03 * breathe;
        break;
      case "listening":
        palette = PALETTES.listening;
        energy = 0.34 + 0.78 * loud;
        flowSpeed = 0.28 + 0.75 * loud;
        spinSpeed = 0.14 + 0.25 * loud;
        extent = 0.92 + 0.12 * loud;
        swell = loud;
        twist = 0.8 + 0.5 * loud;
        hue = (pitch - 0.5) * 80;
        break;
      case "transcribing": {
        const spinUp = st < 1.05;
        palette = PALETTES.listening;
        energy = spinUp ? 0.72 : 0.44;
        flowSpeed = spinUp ? 0.6 : 0.24;
        spinSpeed = spinUp ? (rm ? 0.8 : 5.4) : 0.3;
        twist = spinUp ? (rm ? 1.0 : 2.4) : 0.8;
        extent = spinUp ? 1.02 : 0.92;
        swell = spinUp ? 0.35 : 0.1;
        break;
      }
      case "sending": {
        const p = Math.min(1, (st * 1000) / ORB_SENDING_MS);
        palette = mixPalette(PALETTES.listening, agentPalette, p * p * (3 - 2 * p));
        energy = 0.5;
        flowSpeed = 0.26;
        spinSpeed = 0.3;
        extent = 0.92;
        ring = 1;
        progress = p;
        break;
      }
      case "building": {
        const pulse = 0.5 + 0.5 * Math.sin(st * 2.0 * slow);
        palette = agentPalette;
        energy = 0.58 + 0.16 * pulse;
        flowSpeed = 0.3;
        spinSpeed = 0.22;
        twist = 0.9;
        extent = 0.94 + 0.03 * pulse;
        swell = 0.2 + 0.25 * pulse;
        break;
      }
      case "error":
        if (st < 0.75) {
          palette = PALETTES.red;
          // Reduced motion holds the flash steady instead of flickering it.
          energy = rm ? 0.6 : 0.3 + 0.6 * (flicker(Math.floor(this.now * 17)) > 0.42 ? 1 : 0.1);
          flowSpeed = 0.5;
        } else {
          palette = PALETTES.dimred;
          energy = 0.13;
          flowSpeed = 0.08;
          spinSpeed = 0.03;
          extent = 0.78;
        }
        break;
    }

    const flash = input.state === "error" && st < 0.75;
    const uEnergy = this.ease("energy", energy, dt, flash ? 0.03 : 0.16, flash ? 0.05 : 0.45);
    const uExtent = this.ease("extent", extent, dt, 0.14, 0.5);
    const uSwell = this.ease("swell", swell * (rm ? 0.4 : 1), dt, 0.09, 0.4);
    const uTwist = this.ease("twist", twist, dt, 0.4, 0.9);
    this.flow += dt * this.ease("flowSpeed", flowSpeed, dt, 0.2, 0.6) * slow;
    this.spin += dt * this.ease("spinSpeed", spinSpeed, dt, 0.3, 0.75) * slow;
    const light = this.ease("light", input.surface.light ? 1 : 0, dt, 0.18);
    const uRing = this.ease("ring", ring, dt, 0.12, 0.3);
    const h = this.ease("hue", hue, dt, 0.35);
    const paletteTau = flash ? 0.07 : 0.42;
    const c0 = this.easeRgb("c0", hueRotate(palette[0], h), dt, paletteTau);
    const c1 = this.easeRgb("c1", hueRotate(palette[1], h), dt, paletteTau);
    const c2 = this.easeRgb("c2", hueRotate(palette[2], h), dt, paletteTau);
    const glow: Rgb = [
      c0[0] * 0.4 + c1[0] * 0.3 + c2[0] * 0.3,
      c0[1] * 0.4 + c1[1] * 0.3 + c2[1] * 0.3,
      c0[2] * 0.4 + c1[2] * 0.3 + c2[2] * 0.3,
    ];
    // The accent at the glow's own brightness, so leaning toward it changes hue, not strength.
    const accent = input.surface.accent;
    const scale = luminance(glow) / Math.max(luminance(accent), 0.05);
    const accentGlow: Rgb = [accent[0] * scale, accent[1] * scale, accent[2] * scale];
    const glowTail = this.easeRgb("tail", mix3(glow, accentGlow, TAIL_ACCENT), dt, 0.3);
    const foreground = this.easeRgb("fg", input.surface.foreground, dt, 0.18);
    return {
      flow: this.flow,
      spin: this.spin,
      twist: uTwist,
      energy: uEnergy,
      extent: uExtent,
      swell: uSwell,
      light,
      ring: uRing,
      progress,
      c0,
      c1,
      c2,
      glow,
      glowTail,
      ink: foreground,
      inkAlpha: INK_GLOW * light,
      ringColor: foreground,
      bands,
    };
  }
}

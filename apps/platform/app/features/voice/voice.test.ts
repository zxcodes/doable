import { expect, test } from "bun:test";

import { ORB_SENDING_MS, OrbMotion, silentVoice, type OrbFrameInput } from "./orb-motion";
import { createVoiceActivity, VOICE_ACTIVITY } from "./voice-activity";
import { measureVoice } from "./voice-meter";

const voice = (loud: number) => ({ ...silentVoice, loud, speaking: loud > 0.14 });

/** Feeds `ms` of one loudness at 50 ms steps and returns the last decision. */
function feed(
  activity: ReturnType<typeof createVoiceActivity>,
  clock: { t: number },
  loud: number,
  ms: number,
) {
  let decision = activity.update(voice(loud), clock.t);
  for (let end = clock.t + ms; clock.t < end;) {
    clock.t += 50;
    decision = activity.update(voice(loud), clock.t);
  }
  return decision;
}

test("stops after 1.3 s of silence once speech was heard", () => {
  const activity = createVoiceActivity();
  const clock = { t: 0 };
  expect(feed(activity, clock, 0.02, 500)).toBe("waiting");
  expect(feed(activity, clock, 0.5, 600)).toBe("speaking");
  expect(feed(activity, clock, 0.02, 1200)).toBe("paused");
  expect(feed(activity, clock, 0.02, 150)).toBe("stop");
});

test("a pause shorter than the silence window keeps listening", () => {
  const activity = createVoiceActivity();
  const clock = { t: 0 };
  feed(activity, clock, 0.5, 600);
  expect(feed(activity, clock, 0.02, 900)).toBe("paused");
  expect(feed(activity, clock, 0.5, 400)).toBe("speaking");
  expect(feed(activity, clock, 0.02, 900)).toBe("paused");
});

test("a click is not speech, and nothing said ends as no speech", () => {
  const activity = createVoiceActivity();
  const clock = { t: 0 };
  feed(activity, clock, 0.02, 1000);
  expect(feed(activity, clock, 0.6, 100)).toBe("waiting");
  expect(feed(activity, clock, 0.02, 3000)).toBe("waiting");
  expect(activity.heard()).toBe(false);
  expect(feed(activity, clock, 0.02, VOICE_ACTIVITY.noSpeechMs)).toBe("no-speech");
});

test("a steady hum neither counts as speech nor keeps the recording open", () => {
  const activity = createVoiceActivity();
  const clock = { t: 0 };
  expect(feed(activity, clock, 0.12, 4000)).toBe("waiting");
  feed(activity, clock, 0.6, 800);
  expect(activity.heard()).toBe(true);
  expect(feed(activity, clock, 0.12, 2000)).toBe("stop");
});

test("the recorder's limit ends the recording", () => {
  const activity = createVoiceActivity();
  const clock = { t: 0 };
  feed(activity, clock, 0.5, 400);
  // Continuous speech up to the limit.
  expect(feed(activity, clock, 0.5, VOICE_ACTIVITY.maxMs)).toBe("stop");
});

test("measures silence as quiet and a loud tone as speech with a pitch", () => {
  const quiet = measureVoice(new Float32Array(1024), new Uint8Array(512), 48_000 / 1024);
  expect(quiet).toMatchObject({ loud: 0, speaking: false, bands: [0, 0, 0] });
  const time = Float32Array.from({ length: 1024 }, (_, i) => 0.3 * Math.sin(i / 3));
  const spectrum = new Uint8Array(512);
  spectrum[Math.round(1000 / (48_000 / 1024))] = 255;
  const tone = measureVoice(time, spectrum, 48_000 / 1024);
  expect(tone.speaking).toBe(true);
  expect(tone.loud).toBeGreaterThan(0.5);
  expect(tone.pitch).toBeGreaterThan(0.4);
  expect(tone.pitch).toBeLessThan(0.7);
});

const surface = {
  light: false,
  foreground: [0.95, 0.95, 0.95],
  accent: [0.95, 0.95, 0.95],
} as const;
const frame = (input: Partial<OrbFrameInput>): OrbFrameInput => ({
  state: "idle",
  agent: "claude",
  voice: silentVoice,
  reducedMotion: false,
  surface,
  ...input,
});

test("sending runs its ring to full in two seconds and building takes the agent's colours", () => {
  const motion = new OrbMotion();
  motion.step(0.016, frame({ state: "idle" }));
  let u = motion.step(0.016, frame({ state: "sending" }));
  expect(u.progress).toBe(0);
  for (let t = 0; t < ORB_SENDING_MS / 1000; t += 0.05)
    u = motion.step(0.05, frame({ state: "sending" }));
  expect(u.progress).toBe(1);
  expect(u.ring).toBeGreaterThan(0.9);
  for (let t = 0; t < 3; t += 0.05)
    u = motion.step(0.05, frame({ state: "building", agent: "claude" }));
  // Claude is warm: red over blue.
  expect(u.c0[0]).toBeGreaterThan(u.c0[2]);
  expect(u.ring).toBeLessThan(0.05);
  for (let t = 0; t < 3; t += 0.05)
    u = motion.step(0.05, frame({ state: "building", agent: "codex" }));
  // Codex is silver: blue over red.
  expect(u.c0[2]).toBeGreaterThan(u.c0[0]);
});

test("listening follows the voice; reduced motion moves slower", () => {
  const loudVoice = { loud: 0.9, pitch: 0.5, bands: [0.8, 0.6, 0.7] as const, speaking: true };
  const run = (reducedMotion: boolean) => {
    const motion = new OrbMotion();
    let u = motion.step(0.016, frame({ state: "listening", reducedMotion }));
    const quietEnergy = u.energy;
    for (let t = 0; t < 1; t += 0.016)
      u = motion.step(0.016, frame({ state: "listening", voice: loudVoice, reducedMotion }));
    return { quietEnergy, u };
  };
  const full = run(false);
  expect(full.u.energy).toBeGreaterThan(full.quietEnergy + 0.4);
  const reduced = run(true);
  expect(reduced.u.flow).toBeLessThan(full.u.flow * 0.5);
  expect(reduced.u.swell).toBeLessThan(full.u.swell);
});

test("a light page fades in the soft dark glow; a dark page has none", () => {
  const motion = new OrbMotion();
  let u = motion.step(0.016, frame({}));
  expect(u.inkAlpha).toBe(0);
  const light = {
    light: true,
    foreground: [0.09, 0.09, 0.09],
    accent: [0.09, 0.09, 0.09],
  } as const;
  for (let t = 0; t < 2; t += 0.05) u = motion.step(0.05, frame({ surface: light }));
  expect(u.inkAlpha).toBeGreaterThan(0.3);
  expect(u.ringColor[0]).toBeLessThan(0.15);
});

test("one frame after a long gap (a throttled tab) is not counted as speech", () => {
  const activity = createVoiceActivity();
  activity.update(voice(0.02), 0);
  // A single loud frame two seconds later counts at most one clamped step, not 2 s of speech.
  expect(activity.update(voice(0.6), 2000)).toBe("waiting");
  expect(activity.heard()).toBe(false);
});

import type { VoiceFrame } from "./orb-motion";

/**
 * Voice-activity detection on the meter's loudness, for hands-free stop. Speech starts once the
 * level stays over the threshold long enough to rule out a click or a cough; recording stops
 * after a stretch of silence once speech was heard, or gives up when nothing was said.
 */
export const VOICE_ACTIVITY = {
  /** Loudness that counts as speech, before the room's noise floor is added. */
  speechLevel: 0.14,
  /** Speech must clear the noise floor by this much. */
  floorMargin: 0.1,
  /** Below this (and the floor margin) the room is silent; between the two is hysteresis. */
  silenceLevel: 0.08,
  /** Speech held this long counts as speech. */
  speechMs: 250,
  /** Silence after speech that ends the recording. */
  silenceMs: 1300,
  /** Nothing said within this time ends the recording as "no speech". */
  noSpeechMs: 8000,
  /** The recorder's own limit (the dictation endpoint accepts 120 s; it stops at 119 s). */
  maxMs: 119_000,
  /** The longest step one frame may count: after a gap (a throttled tab) one loud frame is not speech. */
  maxStepMs: 100,
} as const;

export type VoiceActivityDecision = "waiting" | "speaking" | "paused" | "stop" | "no-speech";

export type VoiceActivity = {
  /** Feed one frame at a monotonic time in milliseconds. */
  update: (frame: VoiceFrame, now: number) => VoiceActivityDecision;
  /** Whether speech has been heard yet. */
  heard: () => boolean;
};

export function createVoiceActivity(options: Partial<typeof VOICE_ACTIVITY> = {}): VoiceActivity {
  const o = { ...VOICE_ACTIVITY, ...options };
  let startedAt: number | undefined;
  let last: number | undefined;
  let floor = 0;
  let loudFor = 0;
  let quietFor = 0;
  let heard = false;
  let speaking = false;
  return {
    heard: () => heard,
    update(frame, now) {
      startedAt ??= now;
      const dt = last === undefined ? 0 : Math.min(o.maxStepMs, Math.max(0, now - last));
      last = now;
      const elapsed = now - startedAt;
      if (elapsed >= o.maxMs) return heard ? "stop" : "no-speech";
      const loudLevel = Math.max(o.speechLevel, floor + o.floorMargin);
      const quietLevel = Math.max(o.silenceLevel, floor + o.floorMargin / 2);
      if (frame.loud >= loudLevel) {
        loudFor += dt;
        quietFor = 0;
        if (loudFor >= o.speechMs) {
          heard = true;
          speaking = true;
        }
      } else if (frame.loud <= quietLevel) {
        loudFor = 0;
        quietFor += dt;
        speaking = false;
      } else if (!speaking) {
        loudFor = 0;
      }
      // A slow noise floor learned from frames below speech, so a steady hum is never speech
      // and never keeps the recording open, and speech itself never raises it.
      if (frame.loud < loudLevel) floor += (frame.loud - floor) * Math.min(1, dt / 1500);
      if (heard && quietFor >= o.silenceMs) return "stop";
      if (!heard && elapsed >= o.noSpeechMs) return "no-speech";
      if (speaking) return "speaking";
      return heard ? "paused" : "waiting";
    },
  };
}

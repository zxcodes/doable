import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { z } from "zod";

import {
  useComposerDictation,
  useDictationSupport,
  type DictationFailure,
} from "../workspace/composer-dictation";
import {
  BROWSER_VOICE_NOTICE,
  PlaybackBlockedError,
  ReplyReader,
  SpeechQueue,
  SpeechUnavailableError,
  type SpeechVoice,
} from "./read-aloud";
import { createVoiceActivity } from "./voice-activity";
import { VoiceMeter } from "./voice-meter";
import type { VoiceLane, VoiceRecorder } from "./voice-mode";

/** Voice mode itself (the new-app switch), and reading replies aloud. Both start off. */
export const VOICE_MODE_KEY = "doable-voice-mode";
export const READ_ALOUD_KEY = "doable-voice-read-aloud";

const preferenceListeners = new Set<() => void>();

function readPreference(key: string) {
  try {
    return globalThis.localStorage?.getItem(key) === "on";
  } catch {
    return false;
  }
}

function subscribePreference(notify: () => void) {
  preferenceListeners.add(notify);
  // Another tab changing it moves this one too.
  globalThis.addEventListener?.("storage", notify);
  return () => {
    preferenceListeners.delete(notify);
    globalThis.removeEventListener?.("storage", notify);
  };
}

/** A switch kept in this browser, like the theme. The server renders it off. */
export function useVoicePreference(key: string) {
  const value = useSyncExternalStore(
    subscribePreference,
    () => readPreference(key),
    () => false,
  );
  const set = (next: boolean) => {
    try {
      localStorage.setItem(key, next ? "on" : "off");
    } catch {
      // The switch still applies for this page when storage is unavailable.
    }
    for (const notify of preferenceListeners) notify();
  };
  return [value, set] as const;
}

const activationEvents = ["keydown", "pointerup", "click"] as const;

function subscribeActivation(notify: () => void) {
  // Activation is recorded as the event is dispatched; read it once that event has finished.
  const later = () => setTimeout(notify, 0);
  for (const type of activationEvents) window.addEventListener(type, later, true);
  return () => {
    for (const type of activationEvents) window.removeEventListener(type, later, true);
  };
}

/**
 * Whether the page has had a user gesture, so an AudioContext may run. Browsers without the
 * UserActivation API count as active.
 */
export function useUserActivation() {
  return useSyncExternalStore(
    subscribeActivation,
    () => globalThis.navigator?.userActivation?.hasBeenActive ?? true,
    () => true,
  );
}

const webAudio = () => "AudioContext" in globalThis;

/**
 * Whether voice mode can run in this browser: speech-to-text is configured, it can record, and it
 * has Web Audio (without it nothing tells when the owner stops talking). Undefined while the
 * server's answer is pending.
 */
export function useVoiceSupport() {
  const dictation = useDictationSupport();
  const audio = useSyncExternalStore(subscribeNothing, webAudio, () => false);
  if (dictation.pending) return undefined;
  return dictation.supported && audio;
}

function subscribeNothing() {
  return () => {};
}

/** How long a fresh AudioContext may stay suspended before the browser is taken to want a tap. */
const SUSPENDED_GRACE_MS = 800;
/** How soon an attempt that could not open the microphone yet tries again. */
const RETRY_MS = 300;
/** How long those attempts may go on before the loop reports the microphone did not start. */
const RETRY_LIMIT_MS = 10_000;

/**
 * The hands-free microphone: the dictation recorder (its upload, limits and endpoint), a meter on
 * its stream for the orb, and voice-activity detection that stops it after silence or gives up
 * when nothing was said. It opens whenever the loop may listen and the recorder is idle, and
 * tries again until it does (a start that overlapped an unsettled one, StrictMode's remount, a
 * pause and resume while the permission prompt was open). A recording is dropped, never sent,
 * when `discard` turns true or the page goes to the background.
 */
export function useVoiceListener({
  canListen,
  discard,
  onText,
  onNoSpeech,
  onFailure,
  onHidden,
}: {
  /** Whether the loop may listen, given what the recorder is doing. */
  canListen: (recorder: VoiceRecorder) => boolean;
  /** Something must not be recorded over (a reply read aloud, the open preview). */
  discard: (recorder: VoiceRecorder) => boolean;
  onText: (text: string) => void;
  onNoSpeech: () => void;
  onFailure: (failure: DictationFailure | "needs-tap" | "no-audio" | "stuck") => void;
  /** The page is in the background (any recording was dropped): the loop pauses. */
  onHidden: () => void;
}) {
  // The recorder calls back seconds after it started; it reaches the newest handlers.
  const latest = useRef({ onText, onNoSpeech, onFailure, onHidden });
  useLayoutEffect(() => {
    latest.current = { onText, onNoSpeech, onFailure, onHidden };
  });
  const dictation = useComposerDictation((_message, failure) => latest.current.onFailure(failure));
  const [meter] = useState(() => new VoiceMeter());
  const [attempt, setAttempt] = useState(0);
  const recorder: VoiceRecorder = dictation.starting
    ? "starting"
    : dictation.listening
      ? "listening"
      : dictation.busy
        ? "transcribing"
        : "idle";
  const listen = canListen(recorder);
  const drop = discard(recorder);
  // The recorder is finishing (its stop releases the meter's context before the stream).
  const stopping = dictation.listening && dictation.busy && !dictation.starting;
  /** When the current run of not-yet-open attempts began. */
  const retryingSince = useRef<number | undefined>(undefined);

  const start = useEffectEvent(async () => {
    const result = await dictation.start((text) => latest.current.onText(text));
    // Not open yet and nothing reported: look again shortly; the effect re-checks the loop.
    if (result !== "busy" && result !== "cancelled") {
      retryingSince.current = undefined;
      return false;
    }
    retryingSince.current ??= performance.now();
    if (performance.now() - retryingSince.current < RETRY_LIMIT_MS) return true;
    retryingSince.current = undefined;
    latest.current.onFailure("stuck");
    return false;
  });
  // Each new wish to listen starts its own retry budget (declared first, so it runs first).
  useEffect(() => {
    retryingSince.current = undefined;
  }, [listen]);
  // The microphone is an external system: open it when the loop may listen, never in a
  // background tab. A reply that began speaking in this same commit wins; listening follows once
  // it ends.
  useEffect(() => {
    if (!listen || speech.busy || document.hidden) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    void start().then((again) => {
      if (again && live) retry = setTimeout(() => setAttempt((count) => count + 1), RETRY_MS);
    });
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [listen, attempt]);

  const cancel = useEffectEvent(() => dictation.cancel());
  // Half duplex: a recording that something now talks over is dropped, not sent.
  useEffect(() => {
    if (drop) cancel();
  }, [drop]);

  const recording = recorder === "starting" || recorder === "listening";
  const hide = useEffectEvent(() => {
    // Back in view: look again (the open effect skipped while hidden).
    if (!document.hidden) return setAttempt((count) => count + 1);
    if (recording) dictation.cancel();
    latest.current.onHidden();
  });
  // Page visibility: a background tab never records (its frames stop, so silence would never be
  // detected and the room would be sent) and never opens the mic later by itself: the loop pauses,
  // including when the page opens in the background.
  useEffect(() => {
    hide();
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);

  const stop = useEffectEvent(() => void dictation.stop());
  const giveUp = useEffectEvent((failure?: "needs-tap" | "no-audio") => {
    dictation.cancel();
    if (failure) latest.current.onFailure(failure);
    else latest.current.onNoSpeech();
  });
  const { stream, audioContext } = dictation;
  // Web Audio: measure the recorder's own stream, and end the utterance on silence. A stream
  // without a context while not stopping means the context could not be made at start.
  useEffect(() => {
    if (!stream || stopping) return;
    if (!audioContext) return giveUp("no-audio");
    const detach = meter.attach(audioContext, stream);
    const activity = createVoiceActivity();
    // A context the browser keeps suspended hears nothing; that needs a tap, not "no speech".
    const suspended = setTimeout(() => {
      if (audioContext.state !== "running") giveUp("needs-tap");
    }, SUSPENDED_GRACE_MS);
    if (audioContext.state === "suspended") void audioContext.resume().catch(() => {});
    let frame = requestAnimationFrame(function step(now) {
      const decision =
        audioContext.state === "running" ? activity.update(meter.read(now), now) : "waiting";
      if (decision === "stop") return stop();
      if (decision === "no-speech") return giveUp();
      frame = requestAnimationFrame(step);
    });
    return () => {
      clearTimeout(suspended);
      cancelAnimationFrame(frame);
      detach();
    };
  }, [stream, audioContext, stopping, meter]);

  return { recorder, meter, cancel: dictation.cancel };
}

const synthesisAvailable = () => "speechSynthesis" in globalThis;

/** The most natural English voice the browser has: neural ones first, then US English. */
function browserVoice() {
  let best: SpeechSynthesisVoice | undefined;
  let bestScore = 0;
  for (const voice of speechSynthesis.getVoices()) {
    if (!/^en(?:[-_]|$)/iu.test(voice.lang)) continue;
    const score =
      1 +
      (/natural|premium|enhanced|neural/iu.test(voice.name) ? 8 : 0) +
      (/google/iu.test(voice.name) ? 4 : 0) +
      (/^en[-_]US$/iu.test(voice.lang) ? 2 : 0);
    if (score > bestScore) [best, bestScore] = [voice, score];
  }
  return best;
}

let player: HTMLAudioElement | undefined;

/** Why the endpoint will not speak for this page (any other refusal is worth a retry). */
const SpeechRefusalSchema = z.union([
  z.object({ configured: z.literal(false) }),
  z.object({ limit: z.literal("daily") }),
]);
const DAILY_LIMIT_NOTICE =
  "Today's read-aloud allowance is used up. Reading with the browser's voice";

/** 0.01s of silence: played inside a gesture so the browser lets this element play later. */
const SILENCE =
  "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
let primed = false;

/** Inside a gesture: unlock the shared audio element once, and again after the browser blocked it. */
function primePlayback() {
  if (primed && !speech.needsGesture) return;
  const audio = (player ??= new Audio());
  // A sentence is playing: it already plays, nothing to unlock.
  if (!audio.paused) return;
  audio.src = SILENCE;
  audio.play().then(
    () => {
      primed = true;
      speech.unblock();
    },
    () => {},
  );
}

const gestureEvents = ["pointerdown", "pointerup", "keydown", "touchend"] as const;

/** The browser side of the read-aloud queue: the speech endpoint, one audio element, its voice. */
const browserSpeech: SpeechVoice<Blob> = {
  async synthesize(text, signal) {
    const response = await fetch("/api/voice/speech", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    });
    if (response.status === 503 || response.status === 429) {
      const refusal = SpeechRefusalSchema.safeParse(await response.json().catch(() => null));
      if (refusal.success)
        throw new SpeechUnavailableError(
          "limit" in refusal.data ? DAILY_LIMIT_NOTICE : BROWSER_VOICE_NOTICE,
        );
    }
    if (!response.ok) throw new Error(`Speech failed with ${response.status}`);
    const audio = await response.blob();
    if (!audio.size) throw new Error("Speech was empty");
    return audio;
  },
  async play(clip, signal) {
    const audio = (player ??= new Audio());
    const url = URL.createObjectURL(clip);
    try {
      await new Promise<void>((resolve, reject) => {
        const settle = (error?: Error) => {
          audio.removeEventListener("ended", ended);
          audio.removeEventListener("error", failed);
          signal.removeEventListener("abort", aborted);
          if (error) reject(error);
          else resolve();
        };
        const ended = () => settle();
        const failed = () => settle(new Error("Speech could not play"));
        const aborted = () => {
          audio.pause();
          settle();
        };
        audio.addEventListener("ended", ended);
        audio.addEventListener("error", failed);
        signal.addEventListener("abort", aborted);
        audio.src = url;
        // play() rejects with a DOMException: NotAllowedError is the autoplay policy.
        audio.play().catch((error: DOMException) => {
          settle(
            error.name === "NotAllowedError"
              ? new PlaybackBlockedError()
              : new Error("Speech could not play"),
          );
        });
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  hasFallback: synthesisAvailable,
  speakFallback(text, signal) {
    return new Promise<void>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      // English like the transcription, not whatever the system voice defaults to.
      utterance.lang = "en-US";
      const voice = browserVoice();
      if (voice) utterance.voice = voice;
      const done = () => {
        signal.removeEventListener("abort", stop);
        resolve();
      };
      const stop = () => {
        speechSynthesis.cancel();
        done();
      };
      utterance.addEventListener("end", done);
      utterance.addEventListener("error", done);
      signal.addEventListener("abort", stop);
      speechSynthesis.speak(utterance);
    });
  },
};

/**
 * Reading aloud as a store, so a reply that starts speaking blocks the microphone in the same
 * commit (the listener reads it before it opens the mic). Busy covers fetching and playing.
 */
const speech = new SpeechQueue(browserSpeech);
/** Each mounted reader's mute: the turns running now say nothing more. */
const readers = new Set<() => void>();

/**
 * Stops reading aloud now (Stop, pause, End, or the switch turned off), including the rest of the
 * turns that are still running.
 */
export function hushReplies() {
  for (const mute of readers) mute();
  speech.cancel();
}

/**
 * Reads replies aloud sentence by sentence as they stream, with OpenRouter's speech through
 * `/api/voice/speech` (the browser's own voice when that is unavailable), only while enabled.
 * While it speaks the loop does not listen, so the microphone never hears the speaker.
 */
export function useReadAloud(enabled: boolean, lanes: readonly VoiceLane[], connected: boolean) {
  const speaking = useSyncExternalStore(
    speech.subscribe,
    () => speech.busy,
    () => false,
  );
  const notice = useSyncExternalStore(
    speech.subscribe,
    () => speech.notice,
    () => undefined,
  );
  const [reader] = useState(() => new ReplyReader());
  const latest = useRef(lanes);
  useLayoutEffect(() => {
    latest.current = lanes;
  });

  const wasConnected = useRef(connected);

  // Audio is an external system: queue the sentences the journal just finished. Sentences that
  // finish while the switch is off are passed over, never read later, and so is what a stream
  // that came back replays.
  useEffect(() => {
    if (connected && !wasConnected.current) reader.catchUp();
    wasConnected.current = connected;
    const due = reader.take(lanes);
    if (enabled) speech.enqueue(due.map((line) => line.text));
  }, [enabled, lanes, connected, reader]);

  // Browser autoplay: each gesture on the page may unlock the audio element for later sentences.
  useEffect(() => {
    if (!enabled) return;
    for (const type of gestureEvents) window.addEventListener(type, primePlayback, true);
    return () => {
      for (const type of gestureEvents) window.removeEventListener(type, primePlayback, true);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) speech.cancel();
  }, [enabled]);
  useEffect(() => {
    const mute = () => reader.hush(latest.current);
    readers.add(mute);
    return () => {
      readers.delete(mute);
      speech.cancel();
    };
  }, [reader]);

  return { speaking: enabled && speaking, notice: enabled ? notice : undefined };
}

/** Space pauses or resumes, except while typing or on another control. */
export function useSpaceToggle(enabled: boolean, onToggle: () => void) {
  const toggle = useEffectEvent(onToggle);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(
          // A caption stream reached by keyboard scrolls with Space instead.
          "button, a, input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog], [data-slot=voice-captions]:focus-visible",
        ) &&
        !target.closest("[data-voice-orb] > button")
      )
        return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

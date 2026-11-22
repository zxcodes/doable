import { fetchServerSentEvents, useTranscription } from "@tanstack/ai-react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";

const DictationConfig = z.object({ configured: z.boolean() });
const subscribeBrowserCapability = () => () => undefined;
const browserSupportsDictation = () =>
  "getUserMedia" in (globalThis.navigator?.mediaDevices ?? {}) && "MediaRecorder" in globalThis;

async function runWithCleanup<T>(action: () => Promise<T>, cleanup: () => void): Promise<T> {
  try {
    return await action();
  } finally {
    cleanup();
  }
}

function createTranscriptionConnection() {
  let durationMs = 0;
  return {
    connection: fetchServerSentEvents("/api/composer/transcription", () => ({
      headers: { "x-doable-audio-duration-ms": String(durationMs) },
    })),
    setDuration(value: number) {
      durationMs = value;
    },
  };
}

/** Whether the server has a speech-to-text key; the mic and voice mode show only when it does. */
export const dictationConfigQueryOptions = () =>
  queryOptions({
    queryKey: ["composer-transcription-config"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/composer/transcription", { signal });
      if (!response.ok) throw new Error("Dictation configuration unavailable");
      return DictationConfig.parse(await response.json());
    },
    retry: false,
  });

/** Dictation is configured on the server and this browser can record. */
export function useDictationSupport() {
  const config = useQuery(dictationConfigQueryOptions());
  const configured = config.data?.configured === true;
  const browserSupported = useSyncExternalStore(
    subscribeBrowserCapability,
    browserSupportsDictation,
    () => false,
  );
  return {
    configured,
    browserSupported,
    supported: configured && browserSupported,
    /** The server has not answered yet. */
    pending: config.isPending,
  };
}

export type DictationStart = "started" | "busy" | "cancelled" | "failed" | "unavailable";

/** What went wrong: the microphone could not start, or the recording or its transcription failed. */
export type DictationFailure = "microphone" | "transcription";

export function useComposerDictation(
  onError: (message: string, failure: DictationFailure) => void,
) {
  const { configured, browserSupported } = useDictationSupport();
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const bookmark = useRef<((text: string) => void) | null>(null);
  const [transcriptionConnection] = useState(createTranscriptionConnection);
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const capture = useRef<{
    recorder: MediaRecorder;
    stream: MediaStream;
    chunks: Blob[];
    startedAt: number;
    bytes: number;
    events: AbortController;
    rejectStop?: (error: Error) => void;
  } | null>(null);
  const [threadId] = useState(() => crypto.randomUUID());
  const audioContext = useRef<AudioContext | null>(null);
  const [visualization, setVisualization] = useState<AudioContext | null>(null);
  const releaseVisualization = () => {
    const context = audioContext.current;
    audioContext.current = null;
    setVisualization(null);
    if (context) void context.close().catch(() => {});
  };
  // Own one native capture so recording and visualization share the same microphone.
  const releaseCapture = () => {
    const active = capture.current;
    capture.current = null;
    if (active) {
      active.events.abort();
      if (active.recorder.state !== "inactive") active.recorder.stop();
      active.stream.getTracks().forEach((track) => track.stop());
      active.rejectStop?.(new Error("Recording cancelled"));
    }
    setStream(null);
  };
  const transcription = useTranscription({
    threadId,
    connection: transcriptionConnection.connection,
    onResult: (result) => {
      bookmark.current?.(result.text);
      bookmark.current = null;
    },
    onError: () => {
      bookmark.current = null;
      onError("Dictation failed. Your draft has not been sent.", "transcription");
    },
  });
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    // Unblock the draft even if the native permission prompt remains unanswered.
    // startingRef still prevents another acquisition until the pending one settles.
    setStarting(false);
    bookmark.current = null;
    releaseCapture();
    transcription.stop();
    releaseVisualization();
  };
  const current = useRef({ cancel, stop: async () => {} });
  const stop = async () => {
    if (stoppingRef.current || !bookmark.current) return;
    stoppingRef.current = true;
    setStopping(true);
    const target = bookmark.current;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    releaseVisualization();
    await runWithCleanup(
      async () => {
        try {
          const active = capture.current;
          if (!active) return;
          const blob = await new Promise<Blob>((resolve, reject) => {
            active.rejectStop = reject;
            active.recorder.addEventListener(
              "stop",
              () => {
                active.rejectStop = undefined;
                const result = new Blob(active.chunks, { type: active.recorder.mimeType });
                releaseCapture();
                resolve(result);
              },
              { once: true, signal: active.events.signal },
            );
            active.recorder.stop();
          });
          const duration = performance.now() - active.startedAt;
          if (bookmark.current !== target) return;
          if (
            blob.size > 10 * 1024 * 1024 ||
            blob.size === 0 ||
            duration > 120_000 ||
            !/^audio\/(webm|mp4)(;|$)/.test(blob.type)
          ) {
            cancel();
            onError(
              "Dictation requires audio/webm or audio/mp4, at most 120 seconds and 10 MiB.",
              "transcription",
            );
            return;
          }
          transcriptionConnection.setDuration(duration);
          const audio = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener(
              "load",
              () =>
                // readAsDataURL settles with a string; anything else is a failed read.
                reader.result === null || reader.result instanceof ArrayBuffer
                  ? reject(new Error("Recording could not be read"))
                  : resolve(reader.result),
              { once: true },
            );
            reader.addEventListener(
              "error",
              () => reject(new Error("Recording could not be read")),
              { once: true },
            );
            reader.readAsDataURL(blob);
          });
          if (bookmark.current !== target) return;
          await transcription.generate({ audio });
        } catch {
          if (bookmark.current !== target) return;
          cancel();
          onError("Dictation failed. Your draft has not been sent.", "transcription");
        }
      },
      () => {
        stoppingRef.current = false;
        setStopping(false);
      },
    );
  };
  useLayoutEffect(() => {
    current.current = { cancel, stop };
  });
  useEffect(() => {
    return () => {
      current.current.cancel();
    };
  }, []);
  return {
    supported: configured && browserSupported,
    listening: stream !== null,
    stream,
    audioContext: visualization,
    starting,
    busy: starting || stopping || transcription.isLoading,
    cancel,
    stop,
    /**
     * Opens the microphone. `busy` means an earlier start or stop has not settled yet (try again
     * shortly); `cancelled` that it was cancelled while the microphone opened.
     */
    async start(insert: (text: string) => void): Promise<DictationStart> {
      if (!configured || !browserSupported) return "unavailable";
      if (startingRef.current || stoppingRef.current || bookmark.current) return "busy";
      startingRef.current = true;
      setStarting(true);
      bookmark.current = insert;
      const target = bookmark.current;
      let microphone: MediaStream | null = null;
      return runWithCleanup(
        async (): Promise<DictationStart> => {
          try {
            // Resume during the tap, before waiting for microphone permission (mobile Safari).
            // Visualization is optional; recorder support must not depend on Web Audio.
            if ("AudioContext" in globalThis) {
              try {
                audioContext.current = new AudioContext();
                setVisualization(audioContext.current);
                void audioContext.current.resume().catch(() => {});
              } catch {
                releaseVisualization();
              }
            }
            microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (bookmark.current !== target) {
              microphone.getTracks().forEach((track) => track.stop());
              return "cancelled";
            }
            // Let the browser choose its native WebM or MP4 format.
            const recorder = new MediaRecorder(microphone);
            const active = {
              recorder,
              stream: microphone,
              chunks: new Array<Blob>(),
              startedAt: performance.now(),
              bytes: 0,
              events: new AbortController(),
            };
            capture.current = active;
            recorder.addEventListener(
              "dataavailable",
              ({ data }) => {
                active.bytes += data.size;
                if (active.bytes > 10 * 1024 * 1024) {
                  cancel();
                  onError(
                    "Dictation requires audio/webm or audio/mp4, at most 120 seconds and 10 MiB.",
                    "transcription",
                  );
                  return;
                }
                active.chunks.push(data);
              },
              { signal: active.events.signal },
            );
            recorder.addEventListener(
              "error",
              () => {
                cancel();
                onError(
                  "Microphone recording stopped unexpectedly. Your draft has not been sent.",
                  "microphone",
                );
              },
              { signal: active.events.signal },
            );
            recorder.start(1000);
            setStream(microphone);
            // Stop before the hard limit so native finalization can finish within it.
            timer.current = setTimeout(() => void current.current.stop(), 119_000);
            return "started";
          } catch {
            microphone?.getTracks().forEach((track) => track.stop());
            if (bookmark.current !== target) return "cancelled";
            cancel();
            onError("Microphone could not start. Check browser microphone access.", "microphone");
            return "failed";
          }
        },
        () => {
          startingRef.current = false;
          setStarting(false);
        },
      );
    },
  };
}

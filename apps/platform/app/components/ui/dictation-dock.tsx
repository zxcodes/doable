import { Cancel01Icon, StopIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/** A recording-only footer. The recorder owns the microphone and AudioContext. */
export function DictationDock({
  stream,
  audioContext,
  phase,
  onCancel,
  onStop,
}: {
  stream: MediaStream | null;
  audioContext: AudioContext | null;
  phase: "starting" | "listening" | "transcribing";
  onCancel: () => void;
  onStop: () => void;
}) {
  const waveform = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelButton.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (phase === "starting" || (phase === "listening" && !stream)) return;
    const startedAt = performance.now();
    const bars = Array.from(waveform.current?.children ?? []);
    const history = Array.from({ length: bars.length }, () => 0);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    if (phase === "listening" && stream && audioContext && audioContext.state !== "closed") {
      source = audioContext.createMediaStreamSource(stream);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser); // Never connect the microphone to speakers.
    }
    const samples = new Uint8Array(256);
    const update = () => {
      const seconds = Math.floor((performance.now() - startedAt) / 1000);
      if (phase === "listening" && clock.current)
        clock.current.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      if ((phase === "listening" && !analyser) || reducedMotion.matches) {
        for (const bar of bars)
          if (bar instanceof HTMLElement) bar.style.transform = "scaleY(0.08)";
        return;
      }
      // Transcription keeps the same scrolling bars without holding microphone resources.
      const elapsed = (performance.now() - startedAt) / 1000;
      let level = 0.15 + 0.5 * Math.sin(elapsed * 5) ** 2;
      if (analyser) {
        analyser.getByteTimeDomainData(samples);
        const rms = Math.sqrt(
          samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length,
        );
        level = Math.min(1, rms * 5);
      }
      history.shift();
      history.push(level);
      for (const [index, bar] of bars.entries())
        if (bar instanceof HTMLElement)
          bar.style.transform = `scaleY(${Math.max(0.08, history[index] ?? 0)})`;
    };
    // Advance the waveform at 20 Hz without rerendering the editor on every sample.
    const timer = window.setInterval(update, 50);
    update();
    return () => {
      window.clearInterval(timer);
      source?.disconnect();
      analyser?.disconnect();
    };
  }, [stream, audioContext, phase]);

  return (
    <div
      role="group"
      data-slot="dictation-dock"
      aria-label="Dictation controls"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <Button
        ref={cancelButton}
        type="button"
        variant="ghost"
        size="icon-touch"
        aria-label="Cancel dictation"
        title="Cancel dictation"
        onClick={onCancel}
      >
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
      </Button>
      <div data-slot="dictation-state">
        <span role="status">
          {phase === "starting"
            ? "Starting microphone"
            : phase === "listening"
              ? "Listening"
              : "Transcribing"}
        </span>
        {phase === "listening" && (
          <span ref={clock} role="timer" aria-label="Recording duration">
            0:00
          </span>
        )}
      </div>
      <div ref={waveform} data-slot="dictation-waveform" aria-hidden="true">
        {Array.from({ length: 48 }, (_, index) => (
          <span key={index} />
        ))}
      </div>
      <Button
        type="button"
        size="icon-touch"
        aria-label="Stop dictation"
        title="Stop and transcribe into draft"
        disabled={phase !== "listening"}
        onClick={onStop}
      >
        {phase === "listening" ? (
          <HugeiconsIcon icon={StopIcon} strokeWidth={1.75} />
        ) : (
          <Spinner aria-hidden />
        )}
      </Button>
    </div>
  );
}

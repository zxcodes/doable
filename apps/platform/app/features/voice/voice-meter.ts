import { silentVoice, type VoiceFrame } from "./orb-motion";

/**
 * Turns one analyser reading into a voice frame (the mock's MicVoice.step): loudness from RMS,
 * pitch from the spectral centroid between 80 Hz and 4 kHz, and low, mid and high bands.
 */
export function measureVoice(
  time: Float32Array,
  spectrum: Uint8Array,
  hzPerBin: number,
): VoiceFrame {
  let sum = 0;
  for (const sample of time) sum += sample * sample;
  const rms = Math.sqrt(sum / Math.max(1, time.length));
  const loud = Math.min(1, Math.max(0, rms - 0.008) * 7) ** 0.7;
  const bin = (hz: number) => Math.min(spectrum.length - 1, Math.round(hz / hzPerBin));
  let weighted = 0;
  let total = 0;
  for (let i = bin(80); i <= bin(4000); i++) {
    const value = spectrum[i] ?? 0;
    weighted += i * hzPerBin * value;
    total += value;
  }
  const centroid = total > 0 ? weighted / total : 800;
  const pitch = Math.min(1, Math.max(0, Math.log(centroid / 350) / Math.log(2600 / 350)));
  const average = (from: number, to: number) => {
    let s = 0;
    let n = 0;
    for (let i = bin(from); i <= bin(to); i++) {
      s += spectrum[i] ?? 0;
      n++;
    }
    return n ? s / n / 255 : 0;
  };
  const gate = loud > 0.04 ? 1 : 0;
  return {
    loud,
    pitch,
    bands: [
      Math.min(1, average(80, 300) * gate),
      Math.min(1, average(300, 1200) * 1.3 * gate),
      Math.min(1, average(1200, 4000) * 1.8 * gate),
    ],
    speaking: loud > 0.14,
  };
}

/**
 * A live microphone level source for the orb and voice-activity detection. It taps a stream the
 * recorder already owns, through the recorder's AudioContext, and never connects to speakers.
 * Reads within one frame share one measurement.
 */
export class VoiceMeter {
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private time = new Float32Array(0);
  private spectrum = new Uint8Array(0);
  private last: VoiceFrame = silentVoice;
  private readAt = -Infinity;

  /** Starts measuring the stream; the returned function stops. */
  attach(context: AudioContext, stream: MediaStream) {
    this.detach();
    if (context.state === "closed") return () => {};
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.5;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    this.analyser = analyser;
    this.source = source;
    this.time = new Float32Array(analyser.fftSize);
    this.spectrum = new Uint8Array(analyser.frequencyBinCount);
    return () => this.detach();
  }

  detach() {
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.source = null;
    this.analyser = null;
    this.last = silentVoice;
    this.readAt = -Infinity;
  }

  read(now = performance.now()): VoiceFrame {
    const analyser = this.analyser;
    if (!analyser) return silentVoice;
    if (now - this.readAt < 12) return this.last;
    analyser.getFloatTimeDomainData(this.time);
    analyser.getByteFrequencyData(this.spectrum);
    this.last = measureVoice(
      this.time,
      this.spectrum,
      analyser.context.sampleRate / analyser.fftSize,
    );
    this.readAt = now;
    return this.last;
  }
}

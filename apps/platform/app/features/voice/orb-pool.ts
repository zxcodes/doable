/**
 * Keeps one released orb for a moment, so the next orb of the same size continues it instead of
 * starting a new GL context with a blank frame (DESIGN.md "Voice"). A dead orb (its context was
 * lost, even if the browser later restored an empty one) is never kept or handed over.
 */
export class OrbPool<T extends { size: string }> {
  private parked: T | null = null;
  private release: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly options: {
      /** Frees the orb's canvas and context. */
      dispose: (item: T) => void;
      /** Whether the orb can still draw. */
      alive: (item: T) => boolean;
      /** How long a released orb waits for the next one. */
      keepMs: number;
    },
  ) {}

  /** The released orb of this size, if it can still draw; null means start a new one. */
  take(size: T["size"]) {
    const waiting = this.parked;
    if (!waiting || waiting.size !== size) return null;
    this.parked = null;
    clearTimeout(this.release);
    if (this.options.alive(waiting)) return waiting;
    this.options.dispose(waiting);
    return null;
  }

  /** Keeps a released orb for the next one, or frees it when it cannot draw. */
  park(item: T) {
    if (!this.options.alive(item)) return this.options.dispose(item);
    const previous = this.parked;
    clearTimeout(this.release);
    if (previous && previous !== item) this.options.dispose(previous);
    this.parked = item;
    this.release = setTimeout(() => {
      if (this.parked !== item) return;
      this.parked = null;
      this.options.dispose(item);
    }, this.options.keepMs);
  }
}

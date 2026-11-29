/**
 * Coalesces rapid async sends: 1 in-flight + 1 latest pending.
 * Keeps realtime feel (sends at most every `minIntervalMs`) without request storms.
 */
export interface LatestWinsSender<T> {
  /** Enqueue position; sends now or coalesces while in-flight/rate-limited. */
  push: (value: T) => void;
  /** Send latest pending immediately (drop/final). Returns when settled. */
  flush: () => Promise<void>;
  /** Drop pending and prevent future sends from queued timers. */
  dispose: () => void;
}

export function createLatestWinsSender<T>(
  send: (value: T) => Promise<void>,
  minIntervalMs = 100,
): LatestWinsSender<T> {
  let inFlight = false;
  let pending: { value: T } | null = null;
  let lastSentAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let currentDrain: Promise<void> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = () => {
    if (disposed || inFlight || !pending) return;
    const wait = Math.max(0, minIntervalMs - (Date.now() - lastSentAt));
    if (wait === 0) {
      void drain();
      return;
    }
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      void drain();
    }, wait);
  };

  const drain = async (): Promise<void> => {
    if (disposed || inFlight || !pending) return;
    const next = pending.value;
    pending = null;
    inFlight = true;
    lastSentAt = Date.now();
    const run = (async () => {
      try {
        await send(next);
      } finally {
        inFlight = false;
        currentDrain = null;
        if (!disposed && pending) schedule();
      }
    })();
    currentDrain = run;
    await run;
  };

  return {
    push(value: T) {
      if (disposed) return;
      pending = { value };
      if (inFlight) return;
      schedule();
    },
    async flush() {
      if (disposed) return;
      clearTimer();
      while (!disposed) {
        if (currentDrain) {
          await currentDrain;
          continue;
        }
        if (inFlight) {
          await new Promise((r) => setTimeout(r, 0));
          continue;
        }
        if (!pending) return;
        await drain();
      }
    },
    dispose() {
      disposed = true;
      pending = null;
      clearTimer();
    },
  };
}

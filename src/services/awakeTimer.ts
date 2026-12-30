/** Choices of "keep the screen on" timers, in minutes; 0 = no limit. */
export const AWAKE_MINUTES = [0, 5, 10, 15, 30, 60, 120] as const;

/** A saved choice that is not (or no longer) offered falls back to `fallback`. */
export const awakeMinutes = (saved: unknown, fallback: number): number =>
  (AWAKE_MINUTES as readonly unknown[]).includes(saved) ? (saved as number) : fallback;

/** Says "awake" at each `touch()`, and "not awake" once `minutes` have passed without one (never, for 0). */
export function awakeTimer(minutes: number, onChange: (awake: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    touch() {
      clearTimeout(timer);
      onChange(true);
      if (minutes > 0) timer = setTimeout(() => onChange(false), minutes * 60_000);
    },
    stop() {
      clearTimeout(timer);
    },
  };
}

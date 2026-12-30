import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { awakeMinutes, awakeTimer } from './awakeTimer';

describe('awakeTimer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const min = (n: number) => vi.advanceTimersByTime(n * 60_000);

  it('lets the screen sleep once the time has passed', () => {
    let awake = false;
    awakeTimer(5, (a) => { awake = a; }).touch();
    min(4);
    expect(awake).toBe(true);
    min(1);
    expect(awake).toBe(false);
  });

  it('starts again at each touch, also after it ran out', () => {
    let awake = false;
    const t = awakeTimer(5, (a) => { awake = a; });
    t.touch();
    min(4);
    t.touch();
    min(4);
    expect(awake).toBe(true);
    min(1);
    expect(awake).toBe(false);
    t.touch();
    expect(awake).toBe(true);
  });

  it('never runs out without a limit, and says nothing once stopped', () => {
    const always = vi.fn();
    awakeTimer(0, always).touch();
    min(24 * 60);
    expect(always.mock.calls).toEqual([[true]]);
    const stopped = vi.fn();
    const t = awakeTimer(5, stopped);
    t.touch();
    t.stop();
    min(10);
    expect(stopped.mock.calls).toEqual([[true]]);
  });

  it('keeps only offered choices', () => {
    expect(awakeMinutes(0, 15)).toBe(0);
    expect(awakeMinutes(30, 15)).toBe(30);
    expect(awakeMinutes(7, 15)).toBe(15);
    expect(awakeMinutes(undefined, 15)).toBe(15);
  });
});

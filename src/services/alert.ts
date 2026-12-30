/**
 * Mistake alert during the recitation check: a short low buzz and a vibration.
 * prime() must be called from a tap (starting the check) so the sound is allowed to play later.
 */
import { Capacitor } from '@capacitor/core';

/** How long the alert lasts; the listener ignores the microphone for this long so it never hears it. */
export const BUZZ_MS = 320;

let ctx: AudioContext | null = null;
let haptics: Promise<typeof import('@capacitor/haptics')> | null = null;

export function primeBuzz(): void {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch { /* no audio output */ }
  if (Capacitor.isNativePlatform()) haptics ??= import('@capacitor/haptics');
}

export function buzz(): void {
  // vibration
  if (Capacitor.isNativePlatform()) {
    haptics ??= import('@capacitor/haptics');
    void haptics.then(({ Haptics }) => Haptics.vibrate({ duration: BUZZ_MS })).catch(() => undefined);
  } else if ('vibrate' in navigator) {
    try { navigator.vibrate([140, 60, 120]); } catch { /* not allowed */ }
  }
  // sound: two detuned low square waves, a clear "wrong" buzz
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime + 0.01;
    const end = t + BUZZ_MS / 1000;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.22, t + 0.015);
    gain.gain.setValueAtTime(0.22, end - 0.05);
    gain.gain.linearRampToValueAtTime(0, end);
    gain.connect(ctx.destination);
    for (const f of [110, 116]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(gain);
      o.start(t);
      o.stop(end + 0.02);
    }
  } catch { /* no audio output */ }
}

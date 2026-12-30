/** Light touch feedback: native haptics in the app, vibration in a browser that has it. */
import { Capacitor } from '@capacitor/core';

let native: Promise<typeof import('@capacitor/haptics')> | null = null;

export function tap(strong = false): void {
  if (Capacitor.isNativePlatform()) {
    native ??= import('@capacitor/haptics');
    void native.then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: strong ? ImpactStyle.Medium : ImpactStyle.Light })).catch(() => undefined);
  } else if ('vibrate' in navigator) {
    try { navigator.vibrate(strong ? 30 : 8); } catch { /* not allowed */ }
  }
}

/**
 * Bridge to the native recitation plugin (android/…/SanadRecitationPlugin.kt,
 * ios/App/App/SanadRecitationPlugin.swift), which hosts Quran Lab's TajweedFormer
 * SDK. Audio is captured and analysed on the device; nothing is uploaded.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { loadPhonemeOverrides, mapToken } from './phonemeMap';
import type { HeardPhoneme } from './align';

export interface RawToken {
  id: number;
  name: string;
  firstMs: number;
  lastMs: number;
  /** 0..1 mean of the model's confidence head, null when unavailable */
  confidence: number | null;
}

export interface RawWord {
  index: number;
  tokens: number[];
}

export interface RawDecoded {
  tokens: RawToken[];
  words: RawWord[];
  isFinal: boolean;
}

export type EngineState = 'unavailable' | 'needs_download' | 'ready';

export interface EngineStatus {
  state: EngineState;
  /** why it is unavailable: not_installed (SDK not in this build), no_key, unsupported */
  reason?: 'not_installed' | 'no_key' | 'unsupported' | 'error';
  modelMb?: number;
  sdkVersion?: string;
  message?: string;
}

export type EngineEvent =
  | { type: 'speechStarted' | 'speechEnded' | 'interrupted' | 'resumed' }
  | { type: 'ended'; reason: string }
  | { type: 'error'; code: string; message: string };

interface SanadRecitationPlugin {
  status(): Promise<EngineStatus>;
  prepare(): Promise<void>;
  start(opts: { surah: number; ayahFrom: number; ayahTo: number; endOnSilenceMs: number }): Promise<void>;
  finish(): Promise<RawDecoded>;
  cancel(): Promise<void>;
  addListener(event: 'chunk', cb: (d: RawDecoded) => void): Promise<PluginListenerHandle>;
  addListener(event: 'event', cb: (e: EngineEvent) => void): Promise<PluginListenerHandle>;
  addListener(event: 'progress', cb: (p: { done: number; total: number }) => void): Promise<PluginListenerHandle>;
}

const SanadRecitation = registerPlugin<SanadRecitationPlugin>('SanadRecitation', {
  web: () => ({
    // The browser build has no on-device model.
    async status() { return { state: 'unavailable', reason: 'not_installed' } as EngineStatus; },
    async prepare() { throw new Error('not_installed'); },
    async start() { throw new Error('not_installed'); },
    async finish() { return { tokens: [], words: [], isFinal: true }; },
    async cancel() {},
    async addListener() { return { remove: async () => {} }; },
  }) as unknown as SanadRecitationPlugin,
});

export async function engineStatus(): Promise<EngineStatus> {
  if (!Capacitor.isNativePlatform()) return { state: 'unavailable', reason: 'not_installed' };
  try {
    return await SanadRecitation.status();
  } catch (e) {
    // Plugin not registered in this native build.
    return { state: 'unavailable', reason: 'not_installed', message: String(e) };
  }
}

export async function prepareEngine(onProgress: (pct: number) => void): Promise<void> {
  const h = await SanadRecitation.addListener('progress', ({ done, total }) => onProgress(total > 0 ? Math.round((done / total) * 100) : 0));
  try {
    await SanadRecitation.prepare();
  } finally {
    await h.remove();
  }
}

/** Convert decoded tokens into canonical phonemes, keeping confidence and word starts. */
export function toHeard(d: RawDecoded): HeardPhoneme[] {
  const wordStarts = new Set(d.words.map((w) => w.tokens[0]));
  const out: HeardPhoneme[] = [];
  d.tokens.forEach((t, idx) => {
    const mapped = mapToken(t.name);
    mapped.forEach((ph, k) =>
      out.push({ ph, conf: t.confidence, startMs: t.firstMs, endMs: t.lastMs, wordStart: k === 0 && wordStarts.has(idx) }),
    );
  });
  return out;
}

export interface Session {
  finish(): Promise<HeardPhoneme[]>;
  cancel(): Promise<void>;
}

export async function startSession(
  range: { surah: number; from: number; to: number },
  onPartial: (heard: HeardPhoneme[]) => void,
  onEvent: (e: EngineEvent) => void,
): Promise<Session> {
  await loadPhonemeOverrides();
  const handles = await Promise.all([
    SanadRecitation.addListener('chunk', (d) => onPartial(toHeard(d))),
    SanadRecitation.addListener('event', onEvent),
  ]);
  const cleanup = () => Promise.all(handles.map((h) => h.remove()));
  try {
    await SanadRecitation.start({ surah: range.surah, ayahFrom: range.from, ayahTo: range.to, endOnSilenceMs: 4000 });
  } catch (e) {
    await cleanup();
    throw e;
  }
  return {
    async finish() {
      try {
        return toHeard(await SanadRecitation.finish());
      } finally {
        await cleanup();
      }
    },
    async cancel() {
      try {
        await SanadRecitation.cancel();
      } finally {
        await cleanup();
      }
    },
  };
}

/**
 * Reads the adhkar aloud, one after another, like the Quran player: each dhikr in turn (optionally as
 * many times as it is said), moving on by itself. They are read in one voice, Hamad Al-Duraihim's
 * recording of Hisn al-Muslim (adhkarVoice.ts), from the device once downloaded. A dhikr he did not
 * record in the app's wording falls back to the chosen Quran reciter (Quran passages) or the device's
 * Arabic voice (text to speech). The screen follows `id` to keep the dhikr being read in view.
 */
import { create } from 'zustand';
import { player, usePlayer } from './player';
import { loadVoice, recordingUrl, type Recording, type VoiceIndex } from './adhkarVoice';
import type { Dhikr } from '../features/adhkar/data';

export interface AdhkarAudioState {
  status: 'idle' | 'playing' | 'error';
  /** the dhikr being read */
  id: string | null;
  /** which repetition of it (from 1) */
  rep: number;
  /** read each dhikr as many times as it is said */
  byCount: boolean;
  error: 'no_voice' | null;
}

export const useAdhkarAudio = create<AdhkarAudioState>(() => ({ status: 'idle', id: null, rep: 0, byCount: false, error: null }));

type Tts = typeof import('@capacitor-community/text-to-speech').TextToSpeech;
let tts: Promise<Tts> | null = null;
const getTts = () => (tts ??= import('@capacitor-community/text-to-speech').then((m) => m.TextToSpeech));
const LANG = 'ar-SA';

class AdhkarReader {
  private items: Dhikr[] = [];
  private index = 0;
  private token = 0;
  /** the reader's recordings, playing one at a time */
  private audio: HTMLAudioElement | null = null;

  /** Read `items` from the one with id `from` to the end. */
  play(items: Dhikr[], from?: string) {
    this.items = items;
    this.index = Math.max(0, items.findIndex((d) => d.id === from));
    void this.run(++this.token);
  }

  next() { this.jump(this.index + 1); }
  previous() { this.jump(this.index - 1); }

  private jump(i: number) {
    if (useAdhkarAudio.getState().status !== 'playing' || i < 0 || i >= this.items.length) return;
    this.halt();
    this.index = i;
    void this.run(++this.token);
  }

  stop() {
    this.token++;
    this.halt();
    useAdhkarAudio.setState({ status: 'idle', id: null, rep: 0 });
  }

  private halt() {
    if (this.audio) { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); }
    void getTts().then((t) => t.stop()).catch(() => undefined);
    if (usePlayer.getState().range) player.stop();
  }

  private async run(token: number) {
    useAdhkarAudio.setState({ status: 'playing', error: null });
    const voice = await loadVoice().catch(() => null);
    /** the adhkar the last recording read besides its own (the Quls are recorded together) */
    let readWith: string[] = [];
    while (token === this.token && this.index < this.items.length) {
      const d = this.items[this.index];
      if (readWith.includes(d.id)) { this.index++; continue; }
      readWith = voice?.files[d.id]?.with ?? [];
      const times = useAdhkarAudio.getState().byCount ? d.c : 1;
      for (let rep = 1; rep <= times && token === this.token; rep++) {
        useAdhkarAudio.setState({ id: d.id, rep });
        try {
          const rec = voice?.files[d.id];
          const done = !!rec && (await this.playRecording(voice!, rec, token));
          if (!done && token === this.token) {
            // another voice reads it, and so the adhkar after it that the recording would have read
            readWith = [];
            await (d.q ? this.recite(d.q, token) : this.speak(d.t ?? ''));
          }
        } catch (e) {
          if (token !== this.token) return;
          useAdhkarAudio.setState({ status: 'error', error: (e as Error).message === 'no_voice' ? 'no_voice' : null, id: null });
          this.token++;
          return;
        }
      }
      if (token !== this.token) return;
      this.index++;
    }
    if (token === this.token) useAdhkarAudio.setState({ status: 'idle', id: null, rep: 0 });
  }

  /**
   * The reader's recording, once: true when it has been heard to its end, false when it could not be
   * played (not downloaded and offline), so that another voice reads it instead.
   */
  private async playRecording(voice: VoiceIndex, rec: Recording, token: number): Promise<boolean> {
    const src = await recordingUrl(voice, rec.f);
    if (token !== this.token) return true;
    const a = (this.audio ??= new Audio());
    return new Promise<boolean>((resolve) => {
      let check = 0;
      const end = (ok: boolean) => {
        window.clearInterval(check);
        a.onended = a.onerror = a.onloadedmetadata = null;
        resolve(ok);
      };
      a.onended = () => end(true);
      a.onerror = () => end(false);
      const start = () => void a.play().catch(() => end(false));
      a.src = src;
      // a part of a longer recording: from its start (sought before a sound is played), until its end;
      // both are in a pause of the reader
      if (rec.from) a.onloadedmetadata = () => { a.currentTime = rec.from!; start(); };
      else start();
      check = window.setInterval(() => {
        if (token !== this.token) end(true); // stopped or moved on: whoever stopped it carries on
        else if (rec.to !== undefined && a.currentTime >= rec.to) { a.pause(); end(true); }
      }, 40);
    });
  }

  /** A Quran passage, by the chosen reciter, once; resolves when it has been recited. */
  private recite([surah, from, to]: [number, number, number], token: number): Promise<void> {
    return new Promise((resolve) => {
      let started = false;
      const unsub = usePlayer.subscribe((s) => {
        if (s.status === 'playing' || s.status === 'loading') started = true;
        // finished, stopped, or failed (offline): go on with the next dhikr
        if ((started && s.status === 'idle') || s.status === 'error' || token !== this.token) {
          unsub();
          if (s.status === 'error') player.stop();
          resolve();
        }
      });
      void player.play({ surah, from, to }, { once: true });
    });
  }

  /** Another dhikr, by the device's Arabic voice; resolves when it has been read. */
  private async speak(text: string) {
    const t = await getTts();
    const ok = await t.isLanguageSupported({ lang: LANG }).then((r) => r.supported).catch(() => true);
    if (!ok) throw new Error('no_voice');
    await t.speak({ text: forSpeech(text), lang: LANG, rate: 0.9, pitch: 1, volume: 1, category: 'playback' });
  }
}

/** The text as a voice should read it: without the honorific sign and Quranic pause marks. */
function forSpeech(text: string): string {
  return text.replace(/ﷺ/g, 'صلى الله عليه وسلم').replace(/[\u06D6-\u06DC\u06DE\u06E9]/g, '').replace(/\s+/g, ' ').trim();
}

export const adhkarReader = new AdhkarReader();

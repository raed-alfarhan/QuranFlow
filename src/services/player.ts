/**
 * Ayah-by-ayah recitation player.
 *  - repeat each ayah N times, repeat the whole range M times (0 = endless)
 *  - playback speed with pitch preserved (slow listening for memorisation)
 *  - basmala before a surah's first ayah (not for al-Fatiha, where it is ayah 1, nor at-Tawbah)
 *  - next ayah prefetched for near-gapless playback
 */
import { create } from 'zustand';
import { localAyahUrl } from './audioStore';
import { remoteAyahUrl } from './reciters';
import type { AyahRange, VerseKey } from '../quran/types';

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

interface Item {
  surah: number;
  ayah: number;
  basmala?: boolean;
}

interface PlayerState {
  status: PlayerStatus;
  range: AyahRange | null;
  /** ayah currently sounding (null while the basmala plays) */
  current: VerseKey | null;
  reciter: string;
  speed: number;
  repeatAyah: number;
  repeatRange: number;
}

export const usePlayer = create<PlayerState>(() => ({
  status: 'idle',
  range: null,
  current: null,
  reciter: 'Husary_128kbps',
  speed: 1,
  repeatAyah: 1,
  repeatRange: 1,
}));

class Player {
  private audio = new Audio();
  private prefetch = new Audio();
  private items: Item[] = [];
  private index = 0;
  private ayahRep = 0;
  private rangeRep = 0;
  private token = 0;
  private objectUrls: string[] = [];
  /** repeat counts for the current play() only (the adhkar reader plays a passage once) */
  private once: { repeatAyah: number; repeatRange: number } | null = null;

  constructor() {
    this.audio.preload = 'auto';
    this.prefetch.preload = 'auto';
    this.audio.addEventListener('ended', () => void this.onEnded());
    this.audio.addEventListener('error', () => {
      if (usePlayer.getState().status !== 'idle') usePlayer.setState({ status: 'error' });
    });
    this.audio.addEventListener('pause', () => {
      if (usePlayer.getState().status === 'playing' && !this.audio.ended) usePlayer.setState({ status: 'paused' });
    });
    this.audio.addEventListener('playing', () => usePlayer.setState({ status: 'playing' }));
  }

  configure(opts: Partial<Pick<PlayerState, 'reciter' | 'speed' | 'repeatAyah' | 'repeatRange'>>) {
    usePlayer.setState(opts);
    if (opts.speed) this.applySpeed();
  }

  private applySpeed() {
    const { speed } = usePlayer.getState();
    this.audio.playbackRate = speed;
    // Keep the reciter's pitch when slowed down.
    (this.audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
  }

  async play(range: AyahRange, opts?: { once?: boolean; repeatAyah?: number }) {
    this.stopInternal();
    this.once = opts?.once ? { repeatAyah: 1, repeatRange: 1 }
      : opts?.repeatAyah ? { repeatAyah: Math.max(opts.repeatAyah, usePlayer.getState().repeatAyah), repeatRange: usePlayer.getState().repeatRange }
      : null;
    const items: Item[] = [];
    if (range.from === 1 && range.surah !== 1 && range.surah !== 9) items.push({ surah: 1, ayah: 1, basmala: true });
    for (let a = range.from; a <= range.to; a++) items.push({ surah: range.surah, ayah: a });
    this.items = items;
    this.index = 0;
    this.ayahRep = 0;
    this.rangeRep = 0;
    usePlayer.setState({ range, status: 'loading' });
    await this.playCurrent();
  }

  private async urlFor(item: Item): Promise<string> {
    const { reciter } = usePlayer.getState();
    const local = await localAyahUrl(reciter, item.surah, item.ayah);
    if (local) {
      if (local.startsWith('blob:')) this.objectUrls.push(local);
      return local;
    }
    return remoteAyahUrl(reciter, item.surah, item.ayah);
  }

  private async playCurrent() {
    const token = ++this.token;
    const item = this.items[this.index];
    if (!item) return this.finish();
    usePlayer.setState({ current: item.basmala ? null : `${item.surah}:${item.ayah}`, status: 'loading' });
    const url = await this.urlFor(item);
    if (token !== this.token) return;
    this.audio.src = url;
    this.applySpeed();
    try {
      await this.audio.play();
    } catch (e) {
      if (token === this.token && (e as Error).name !== 'AbortError') usePlayer.setState({ status: 'error' });
      return;
    }
    void this.prefetchNext();
  }

  private async prefetchNext() {
    const next = this.items[this.index + 1];
    if (!next) return;
    const url = await this.urlFor(next);
    this.prefetch.src = url;
  }

  private async onEnded() {
    const { repeatAyah, repeatRange } = this.once ?? usePlayer.getState();
    const item = this.items[this.index];
    if (item && !item.basmala && ++this.ayahRep < Math.max(1, repeatAyah)) return this.playCurrent();
    this.ayahRep = 0;
    this.index++;
    if (this.index >= this.items.length) {
      this.rangeRep++;
      if (repeatRange === 0 || this.rangeRep < repeatRange) {
        // Repeat the range without repeating the basmala.
        this.index = this.items[0]?.basmala ? 1 : 0;
      } else return this.finish();
    }
    await this.playCurrent();
  }

  pause() {
    this.audio.pause();
    usePlayer.setState({ status: 'paused' });
  }

  async resume() {
    if (usePlayer.getState().status === 'error') return this.playCurrent();
    try {
      await this.audio.play();
    } catch {
      usePlayer.setState({ status: 'error' });
    }
  }

  next() {
    if (this.index < this.items.length - 1) {
      this.index++;
      this.ayahRep = 0;
      void this.playCurrent();
    }
  }

  previous() {
    const min = this.items[0]?.basmala ? 1 : 0;
    if (this.index > min) {
      this.index--;
      this.ayahRep = 0;
      void this.playCurrent();
    }
  }

  stop() {
    this.stopInternal();
    usePlayer.setState({ status: 'idle', current: null, range: null });
  }

  private stopInternal() {
    this.token++;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.objectUrls.forEach((u) => URL.revokeObjectURL(u));
    this.objectUrls = [];
  }

  private finish() {
    this.stopInternal();
    usePlayer.setState({ status: 'idle', current: null, range: null });
  }
}

export const player = new Player();

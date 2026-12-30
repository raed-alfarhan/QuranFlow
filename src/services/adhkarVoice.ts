/**
 * The adhkar's reader: Hamad Al-Duraihim's recording of Hisn al-Muslim (hisnmuslim.com), one file
 * per dhikr. public/adhkar-audio.json (scripts/build-adhkar-audio.mjs) says which file reads which of
 * the app's adhkar. The files are played from the site, or from the device once downloaded:
 *  - Native: Directory.Data/adhkar/<file>.mp3, played via convertFileSrc
 *  - Web:    Cache Storage ("sanad-audio"), played via object URLs
 */
import { Capacitor } from '@capacitor/core';
import { db } from './db';

export interface Recording { f: number; with?: string[]; from?: number; to?: number }

export interface VoiceIndex {
  /** the reader's name, in Arabic and in Latin letters */
  reader: { ar: string; en: string };
  url: string;
  /** total size of the recordings (bytes) */
  bytes: number;
  /**
   * dhikr id → its recording; `with`: the adhkar after it that the same recording also reads;
   * from, to: the part of a longer recording that reads it (seconds, cut in the reader's pauses)
   */
  files: Record<string, Recording>;
}

const CACHE = 'sanad-audio';
const KEY = 'adhkar:voice';
const native = Capacitor.isNativePlatform();

let index: Promise<VoiceIndex> | null = null;
export function loadVoice(): Promise<VoiceIndex> {
  index ??= fetch(import.meta.env.BASE_URL + 'adhkar-audio.json')
    .then((r) => {
      if (!r.ok) throw new Error(`adhkar audio: ${r.status}`);
      return r.json() as Promise<VoiceIndex>;
    })
    .catch((e) => {
      index = null;
      throw e;
    });
  return index;
}

const remote = (v: VoiceIndex, f: number) => `${v.url}/${f}.mp3`;
const path = (f: number) => `adhkar/${f}.mp3`;
const filesOf = (v: VoiceIndex) => [...new Set(Object.values(v.files).map((x) => x.f))];

/** Whether every recording is on the device (true was kept by the versions that had fewer of them). */
export async function voiceDownloaded(): Promise<boolean> {
  const got = await db.get<number[] | true>('audio', KEY);
  if (!Array.isArray(got)) return false;
  const has = new Set(got);
  return filesOf(await loadVoice()).every((f) => has.has(f));
}

/** Where to play a recording from: the device when downloaded, otherwise the site. */
export async function recordingUrl(v: VoiceIndex, f: number): Promise<string> {
  if (await db.get('audio', KEY)) {
    try {
      if (native) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const { uri } = await Filesystem.getUri({ directory: Directory.Data, path: path(f) });
        await Filesystem.stat({ path: uri });
        return Capacitor.convertFileSrc(uri);
      }
      const res = await (await caches.open(CACHE)).match(remote(v, f));
      if (res) return URL.createObjectURL(await res.blob());
    } catch {
      // missing on the device: from the site
    }
  }
  return remote(v, f);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Downloads every recording, for listening without internet. */
export async function downloadVoice(onProgress: (done: number, total: number) => void, signal?: AbortSignal) {
  const v = await loadVoice();
  const files = filesOf(v);
  const cache = !native && 'caches' in window ? await caches.open(CACHE) : null;
  const fsm = native ? await import('@capacitor/filesystem') : null;
  const queue = [...files];
  let done = 0;
  const worker = async () => {
    for (let f; (f = queue.shift()) !== undefined; ) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const url = remote(v, f);
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      if (fsm) await fsm.Filesystem.writeFile({ directory: fsm.Directory.Data, path: path(f), data: await blobToBase64(await res.blob()), recursive: true });
      else if (cache) await cache.put(url, res);
      onProgress(++done, files.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await db.set('audio', KEY, files);
}

/** Frees the space the recordings take. */
export async function removeVoice() {
  await db.del('audio', KEY);
  const v = await loadVoice();
  if (native) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.rmdir({ directory: Directory.Data, path: 'adhkar', recursive: true }).catch(() => undefined);
  } else if ('caches' in window) {
    const cache = await caches.open(CACHE);
    await Promise.all(filesOf(v).map((f) => cache.delete(remote(v, f))));
  }
}

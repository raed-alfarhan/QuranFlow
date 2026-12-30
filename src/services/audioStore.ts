/**
 * Offline storage for recitation audio.
 *  - Native: files under Directory.Data/audio/<reciter>/<SSSAAA>.mp3, played via convertFileSrc
 *  - Web:    Cache Storage ("sanad-audio"), played via object URLs
 */
import { Capacitor } from '@capacitor/core';
import { db } from './db';
import { ayahFile, remoteAyahUrl } from './reciters';

const CACHE = 'sanad-audio';
const native = Capacitor.isNativePlatform();

async function fs() {
  return import('@capacitor/filesystem');
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function isSurahDownloaded(reciter: string, surah: number): Promise<boolean> {
  return !!(await db.get<boolean>('audio', `${reciter}:${surah}`));
}

/** Local playable URL for an ayah, or null if it is not stored on the device. */
export async function localAyahUrl(reciter: string, surah: number, ayah: number): Promise<string | null> {
  if (!(await isSurahDownloaded(reciter, surah)) && !(surah === 1 && ayah === 1)) return null;
  try {
    if (native) {
      const { Filesystem, Directory } = await fs();
      const { uri } = await Filesystem.getUri({ directory: Directory.Data, path: `audio/${reciter}/${ayahFile(surah, ayah)}` });
      await Filesystem.stat({ path: uri });
      return Capacitor.convertFileSrc(uri);
    }
    if (!('caches' in window)) return null;
    const res = await (await caches.open(CACHE)).match(remoteAyahUrl(reciter, surah, ayah));
    return res ? URL.createObjectURL(await res.blob()) : null;
  } catch {
    return null;
  }
}

export async function downloadSurahAudio(reciter: string, surah: number, verses: number, onProgress: (done: number, total: number) => void, signal?: AbortSignal) {
  // The basmala (001001) is needed to start every surah except 1 and 9.
  const items: [number, number][] = Array.from({ length: verses }, (_, i) => [surah, i + 1]);
  if (surah !== 1 && surah !== 9) items.unshift([1, 1]);
  let done = 0;
  const cache = !native && 'caches' in window ? await caches.open(CACHE) : null;
  const queue = [...items];
  const worker = async () => {
    while (queue.length) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const [s, a] = queue.shift()!;
      const url = remoteAyahUrl(reciter, s, a);
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      if (native) {
        const { Filesystem, Directory } = await fs();
        await Filesystem.writeFile({ directory: Directory.Data, path: `audio/${reciter}/${ayahFile(s, a)}`, data: await blobToBase64(await res.blob()), recursive: true });
      } else if (cache) {
        await cache.put(url, res);
      }
      onProgress(++done, items.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await db.set('audio', `${reciter}:${surah}`, true);
}

export async function removeSurahAudio(reciter: string, surah: number, verses: number) {
  await db.del('audio', `${reciter}:${surah}`);
  if (native) {
    const { Filesystem, Directory } = await fs();
    await Promise.all(
      Array.from({ length: verses }, (_, i) => Filesystem.deleteFile({ directory: Directory.Data, path: `audio/${reciter}/${ayahFile(surah, i + 1)}` }).catch(() => undefined)),
    );
  } else if ('caches' in window) {
    const cache = await caches.open(CACHE);
    await Promise.all(Array.from({ length: verses }, (_, i) => cache.delete(remoteAyahUrl(reciter, surah, i + 1))));
  }
}

/** Text out of the app: the clipboard, the phone's share sheet, a file. */
import { Capacitor } from '@capacitor/core';

export async function copyText(text: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const { Clipboard } = await import('@capacitor/clipboard');
    await Clipboard.write({ string: text });
  } else await navigator.clipboard.writeText(text);
}

export async function shareText(text: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const { Share } = await import('@capacitor/share');
    await Share.share({ text });
  } else if (navigator.share) await navigator.share({ text });
  else await copyText(text);
}

/**
 * Saves a text file on the device. Android: in the Documents folder ('saved'). Where that is not
 * allowed (Android 10 and before, iPhone) the share sheet offers where to keep it ('shared').
 * In a browser: an ordinary download.
 */
export async function saveTextFile(name: string, text: string): Promise<'saved' | 'shared'> {
  const file = name.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() + '.txt';
  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return 'saved';
  }
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
  if (Capacitor.getPlatform() === 'android') {
    try {
      await Filesystem.writeFile({ directory: Directory.Documents, path: file, data: text, encoding: Encoding.UTF8, recursive: true });
      return 'saved';
    } catch { /* not allowed here: share it */ }
  }
  const { uri } = await Filesystem.writeFile({ directory: Directory.Cache, path: file, data: text, encoding: Encoding.UTF8, recursive: true });
  const { Share } = await import('@capacitor/share');
  await Share.share({ files: [uri], title: file });
  return 'shared';
}

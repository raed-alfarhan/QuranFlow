import { useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { toast } from '../../components/ui';
import { BookError } from './book';
import { useLibrary, type BookInfo } from './store';

const ACCEPT = '.epub,.txt,application/epub+zip,text/plain,application/octet-stream';
type As = Parameters<ReturnType<typeof useLibrary.getState>['importFile']>[1];

/** Adds a book from a file; `pick` shows the phone's file chooser. */
export function useImport(onAdded?: (b: BookInfo) => void) {
  const { t } = useI18n();
  const importFile = useLibrary((s) => s.importFile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const as = useRef<As>(undefined);
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const b = await importFile(file, as.current);
      toast(t('seerah.imported'));
      onAdded?.(b);
    } catch (e) {
      const kind = e instanceof BookError ? e.kind : null;
      if (!kind) console.error(e);
      setError(t(kind === 'protected' ? 'seerah.fileLocked' : kind ? 'seerah.badFile' : 'common.error'));
    } finally {
      setBusy(false);
    }
  };
  const input = <input ref={ref} type="file" accept={ACCEPT} hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />;
  return { busy, error, input, pick: (x?: As) => { as.current = x; ref.current?.click(); } };
}

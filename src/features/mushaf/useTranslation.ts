import { useCallback, useEffect, useState } from 'react';
import { downloadTranslation, effectiveTranslation, getDownloadedTranslation } from '../../services/translations';
import { OfflineError } from '../../services/api';
import { useSettings } from '../../store/settings';

/** The user's translation of the meanings for the current UI language. */
export function useActiveTranslation() {
  const lang = useSettings((s) => s.lang);
  const chosen = useSettings((s) => s.translation[s.lang]);
  const id = effectiveTranslation(lang, chosen);
  const [texts, setTexts] = useState<string[] | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'missing' | 'offline' | 'error'>('idle');

  useEffect(() => {
    let alive = true;
    setTexts(null);
    if (id == null) { setState('idle'); return; }
    setState('loading');
    getDownloadedTranslation(id).then((t) => {
      if (!alive) return;
      if (t) { setTexts(t); setState('idle'); } else setState('missing');
    });
    return () => { alive = false; };
  }, [id]);

  const download = useCallback(async () => {
    if (id == null) return;
    setState('loading');
    try {
      setTexts(await downloadTranslation(id));
      setState('idle');
    } catch (e) {
      setState(e instanceof OfflineError ? 'offline' : 'error');
    }
  }, [id]);

  return { id, texts, state, download };
}

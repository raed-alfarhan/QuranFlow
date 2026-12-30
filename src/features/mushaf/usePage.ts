import { useEffect, useState } from 'react';
import { getLoadedPage, loadPage } from '../../quran/data';
import type { PageData } from '../../quran/types';

export function usePage(page: number) {
  const [data, setData] = useState<PageData | undefined>(() => getLoadedPage(page));
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setError(false);
    const cached = getLoadedPage(page);
    if (cached) { setData(cached); return; }
    setData(undefined);
    loadPage(page).then(
      (d) => alive && setData(d),
      () => alive && setError(true),
    );
    return () => { alive = false; };
  }, [page, attempt]);
  return { data, error, retry: () => setAttempt((a) => a + 1) };
}


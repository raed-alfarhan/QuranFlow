import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n';

const SECTIONS = [
  { id: 'quran', to: '/hifz', label: 'hifz.quran' },
  { id: 'tasmee', to: '/tasmee', label: 'nav.tasmee' },
  { id: 'hadith', to: '/hifz?tab=hadith', label: 'hifz.hadith' },
] as const;

/** The sections of the memorisation tab. Going from one to another is not a step to go back through. */
export function HifzTabs({ active }: { active: (typeof SECTIONS)[number]['id'] }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <div className="tabs" role="tablist">
      {SECTIONS.map((s) => (
        <button key={s.id} role="tab" aria-selected={active === s.id} className={active === s.id ? 'active' : ''} onClick={() => navigate(s.to, { replace: true })}>
          {t(s.label)}
        </button>
      ))}
    </div>
  );
}

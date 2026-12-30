import { LANGUAGES } from '../../i18n/languages';
import { useI18n } from '../../i18n';
import { useSettings } from '../../store/settings';
import { BrandHero } from '../../components/Logo';

export function Onboarding() {
  const { t } = useI18n();
  const lang = useSettings((s) => s.lang);
  const set = useSettings((s) => s.set);
  return (
    <div className="screen" style={{ maxWidth: 560, margin: '0 auto', paddingBottom: 'calc(24px + var(--safe-bottom))' }}>
      <BrandHero style={{ marginTop: 12 }}>
        <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>{t('onboarding.welcome')}</div>
        <div style={{ opacity: 0.85, marginTop: 4 }}>{t('app.slogan')}</div>
      </BrandHero>
      <h2 className="section-title">{t('onboarding.chooseLanguage')}</h2>
      <div className="lang-grid" role="radiogroup">
        {LANGUAGES.map((l) => (
          <button
            key={l.code}
            role="radio"
            aria-checked={lang === l.code}
            lang={l.bcp47}
            dir={l.dir}
            className={`lang-btn ${lang === l.code ? 'active' : ''}`}
            onClick={() => set({ lang: l.code })}
          >
            {l.native}
          </button>
        ))}
      </div>
      <p className="muted small center" style={{ marginTop: 14 }}>{t('onboarding.changeLater')}</p>
      <button className="btn lg block" style={{ marginTop: 8 }} onClick={() => set({ onboarded: true })}>
        {t('onboarding.continue')}
      </button>
    </div>
  );
}

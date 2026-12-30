import { useId, type CSSProperties, type ReactNode } from 'react';
import { CALLIGRAM, DROP, DROP_INNER, FINIAL, WORDMARK } from './brandPaths';

/**
 * The Quran & Sunnah emblem: the name as a calligram (ruqaa), «قرآن» over «وسنّة», cut out of a gold drop
 * crowned with the eight-pointed star of the mushaf's hizb marker. Drawn from scripts/build-brand.mjs.
 */
export function Mark({ size = 48, title }: { size?: number; title?: string }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="20 20 68 68" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f0dc94" />
          <stop offset="0.5" stopColor="#d4af3a" />
          <stop offset="1" stopColor="#a8841f" />
        </linearGradient>
      </defs>
      <path d={DROP} fill={`url(#${id}g)`} />
      <path d={DROP_INNER} fill="none" stroke="#0b3d2e" strokeOpacity={0.45} strokeWidth={0.5} />
      <path d={FINIAL} fill={`url(#${id}g)`} />
      {CALLIGRAM.map((p, i) => <path key={i} d={p.d} transform={p.transform} fill="#0b3d2e" />)}
    </svg>
  );
}

/** «قرآن وسنّة» on one line in the brand's ruqaa; takes the current text colour. */
export function Wordmark({ height = 32 }: { height?: number }) {
  const [, , w, h] = WORDMARK.viewBox.split(' ').map(Number);
  return (
    <svg height={height} width={(height * w) / h} viewBox={WORDMARK.viewBox} aria-hidden>
      <path d={WORDMARK.d} fill="currentColor" />
    </svg>
  );
}

/** The green brand panel: the emblem and the name, with whatever goes under them. */
export function BrandHero({ children, style }: { children?: ReactNode; style?: CSSProperties }) {
  return (
    <div className="hero" style={style}>
      <svg className="hero-star" viewBox="20 20 68 68" aria-hidden>
        <path d={DROP} fill="none" stroke="currentColor" strokeWidth={2.5} />
      </svg>
      <div className="brand" role="img" aria-label="قرآن وسنّة · Quran & Sunnah">
        <Mark size={72} />
        <span className="brand-word"><Wordmark height={38} /><span className="brand-latin">QURAN &amp; SUNNAH</span></span>
      </div>
      {children}
    </div>
  );
}

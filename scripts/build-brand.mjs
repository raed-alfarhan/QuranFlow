// Builds every Quran & Sunnah (قرآن وسنّة) brand asset from one definition: the app icons (Android adaptive,
// round, legacy and themed; iOS), the splash screens, the web icons, and the logo paths the app draws itself.
//
//   node scripts/build-brand.mjs
//
// The emblem: the name itself as a calligram. «قرآن» above and «وسنّة» below, in ruqaa, interlocked and
// set in a gold drop crowned with the eight-pointed star of the mushaf's hizb marker (۞). The calligraphy
// is cut out of the drop in deep green. Glyph outlines come from scripts/brand/outlines.json (Aref Ruqaa
// Bold and Reem Kufi Bold, both OFL-1.1).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const O = JSON.parse(readFileSync(join(ROOT, 'scripts/brand/outlines.json'), 'utf8'));

export const COLORS = {
  green: '#0b3d2e', greenLight: '#16684a', greenDeep: '#062419',
  gold: '#d4af3a', goldLight: '#f0dc94', goldDark: '#a8841f', ivory: '#f7efd2',
};

// ---------- geometry (on a 108-unit canvas, like an Android adaptive icon) ----------

/** Two squares crossed at 45°: 16 vertices, alternating outer and inner radius. */
function star(cx, cy, R) {
  const r = (R * Math.cos(Math.PI / 4)) / Math.cos(Math.PI / 8);
  const pts = [];
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI / 2;
    const rad = i % 2 === 0 ? R : r;
    pts.push(`${+(cx + rad * Math.cos(a)).toFixed(2)},${+(cy + rad * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z`;
}

/** A drop: pointed at the top, round at the bottom. */
function drop(cx, top, bot, w) {
  const f = (n) => +n.toFixed(2);
  const k = top + (bot - top) * 0.38;
  return `M${cx},${f(top)}C${f(cx + w * 0.62)},${f(k)} ${f(cx + w * 0.58)},${f(bot)} ${cx},${f(bot)}C${f(cx - w * 0.58)},${f(bot)} ${f(cx - w * 0.62)},${f(k)} ${cx},${f(top)}Z`;
}

const r2 = (n) => +n.toFixed(4);
const aspect = (o) => (o.box.x2 - o.box.x1) / (o.box.y2 - o.box.y1);

/**
 * The calligram: «قرآن» on the upper right, «وسنّة» on the lower left, the second line rising into the
 * first (OVERLAP of a line) and «قرآن» moved right (SHIFT of the lower line's width) so the shadda of
 * «سنّة» clears the nun of «قرآن» and the tail of the waw sweeps under it. Returns path transforms that
 * centre it on (cx, cy) at the given width.
 */
const OVERLAP = 0.26, SHIFT = 0.46, H_QURAN = 1, H_SUNNAH = 1.05;
function calligram(cx, cy, width) {
  const ax = aspect(O.sunnah) * H_SUNNAH * SHIFT, by = H_QURAN * (1 - OVERLAP);
  const bw = Math.max(ax + aspect(O.quran) * H_QURAN, aspect(O.sunnah) * H_SUNNAH), bh = by + H_SUNNAH;
  const s = width / bw, ox = cx - (bw * s) / 2, oy = cy - (bh * s) / 2;
  const at = (o, x, y, h) => {
    const k = (h * s) / (o.box.y2 - o.box.y1);
    return { d: o.d, transform: `translate(${r2(ox + x * s - o.box.x1 * k)} ${r2(oy + y * s - o.box.y1 * k)}) scale(${r2(k)})` };
  };
  return [at(O.quran, ax, 0, H_QURAN), at(O.sunnah, 0, by, H_SUNNAH)];
}

// The emblem on the 108 canvas: drop 57 tall, centred so it fits a launcher's round mask.
const DROP = drop(54, 29, 86, 56);
const DROP_INNER = drop(54, 32.2, 83.6, 51);
const FINIAL = star(54, 25.4, 3.2);
const CALLIGRAM = calligram(54, 65, 40.5);

const defs = `<defs>
  <radialGradient id="sbg" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${COLORS.greenLight}"/><stop offset="0.55" stop-color="${COLORS.green}"/><stop offset="1" stop-color="${COLORS.greenDeep}"/></radialGradient>
  <linearGradient id="sgold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${COLORS.goldLight}"/><stop offset="0.5" stop-color="${COLORS.gold}"/><stop offset="1" stop-color="${COLORS.goldDark}"/></linearGradient>
</defs>`;

const letters = (fill) => CALLIGRAM.map((p) => `<path transform="${p.transform}" fill="${fill}" d="${p.d}"/>`).join('');

/** The emblem, transparent around it. mono: one flat colour with the calligraphy cut out (themed icons). */
function emblem(mono) {
  if (mono) {
    return `<mask id="cut"><rect x="0" y="0" width="108" height="108" fill="#fff"/>${letters('#000')}<path d="${DROP_INNER}" fill="none" stroke="#000" stroke-width="0.5"/></mask>
  <path d="${DROP}" fill="${mono}" mask="url(#cut)"/><path d="${FINIAL}" fill="${mono}"/>`;
  }
  return `<path d="${DROP}" fill="url(#sgold)"/>
  <path d="${DROP_INNER}" fill="none" stroke="${COLORS.green}" stroke-opacity="0.45" stroke-width="0.5"/>
  <path d="${FINIAL}" fill="url(#sgold)"/>
  ${letters(COLORS.green)}`;
}

const background = '<rect x="-50" y="-50" width="208" height="208" fill="url(#sbg)"/>';

/**
 * The icon as an SVG. view: the part of the 108 canvas to show (an adaptive icon shows about the
 * middle 72; a legacy icon has its own margin). shape: none (full bleed), round, or squircle.
 */
function iconSVG({ size, view = [14, 14, 80, 80], bg = true, mono = null, shape = 'none' }) {
  const [x, y, w, h] = view;
  const clip = shape === 'round' ? `<clipPath id="c"><circle cx="${x + w / 2}" cy="${y + h / 2}" r="${w / 2}"/></clipPath>`
    : shape === 'squircle' ? `<clipPath id="c"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w * 0.225}"/></clipPath>` : '';
  const open = clip ? '<g clip-path="url(#c)">' : '<g>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${x} ${y} ${w} ${h}">${defs}${clip ? `<defs>${clip}</defs>` : ''}${open}${bg ? background : ''}${emblem(mono)}</g></svg>`;
}

/** Places an outline so its ink box has height h and is centred on (cx, cy). */
function place(o, cx, cy, h) {
  const b = o.box, k = h / (b.y2 - b.y1);
  return { k, tx: cx - ((b.x1 + b.x2) / 2) * k, ty: cy - ((b.y1 + b.y2) / 2) * k };
}

/** The splash: the emblem over the Latin name, centred on deep green. */
function splashSVG(W, H, u = Math.min(W, H)) {
  const size = u * 0.56; // of the 108 canvas, the emblem spans about 61 units
  const ex = (W - size) / 2, ey = H / 2 - size * 0.58;
  const latin = place(O.latin, W / 2, ey + size * 0.9, u * 0.03);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}
  <radialGradient id="pbg" cx="50%" cy="42%" r="70%"><stop offset="0" stop-color="${COLORS.greenLight}"/><stop offset="0.6" stop-color="${COLORS.green}"/><stop offset="1" stop-color="${COLORS.greenDeep}"/></radialGradient>
  <rect width="${W}" height="${H}" fill="url(#pbg)"/>
  <svg x="${ex}" y="${ey}" width="${size}" height="${size}" viewBox="0 0 108 108">${emblem(null)}</svg>
  <path transform="translate(${latin.tx} ${latin.ty}) scale(${latin.k})" fill="${COLORS.gold}" fill-opacity="0.9" d="${O.latin.d}"/>
</svg>`;
}

async function png(svg, file, { flatten = false } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  let img = sharp(Buffer.from(svg));
  if (flatten) img = img.flatten({ background: COLORS.green }).removeAlpha();
  await img.png({ compressionLevel: 9 }).toFile(file);
}

async function main() {
  const res = join(ROOT, 'android/app/src/main/res');
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

  for (const [d, m] of Object.entries(dens)) {
    const dir = join(res, `mipmap-${d}`);
    // adaptive layers: 108dp each; the launcher masks them to its own shape
    await png(iconSVG({ size: 108 * m, view: [0, 0, 108, 108], bg: false }), join(dir, 'ic_launcher_foreground.png'));
    await png(iconSVG({ size: 108 * m, view: [0, 0, 108, 108], bg: false, mono: '#ffffff' }), join(dir, 'ic_launcher_monochrome.png'));
    await png(`<svg xmlns="http://www.w3.org/2000/svg" width="${108 * m}" height="${108 * m}" viewBox="0 0 108 108">${defs}${background}</svg>`, join(dir, 'ic_launcher_background.png'));
    // legacy launchers (before Android 8)
    await png(iconSVG({ size: 48 * m, view: [16, 16, 76, 76], shape: 'squircle' }), join(dir, 'ic_launcher.png'));
    await png(iconSVG({ size: 48 * m, view: [16, 16, 76, 76], shape: 'round' }), join(dir, 'ic_launcher_round.png'));
  }
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`;
  writeFileSync(join(res, 'mipmap-anydpi-v26/ic_launcher.xml'), adaptive);
  writeFileSync(join(res, 'mipmap-anydpi-v26/ic_launcher_round.xml'), adaptive);
  writeFileSync(join(res, 'values/ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${COLORS.green}</color>\n</resources>\n`);

  // splash (Android before 12 and the Capacitor plugin; Android 12+ shows the icon on the theme colour)
  const splashes = { '': [480, 320], 'land-mdpi': [480, 320], 'land-hdpi': [800, 480], 'land-xhdpi': [1280, 720], 'land-xxhdpi': [1600, 960], 'land-xxxhdpi': [1920, 1280],
    'port-mdpi': [320, 480], 'port-hdpi': [480, 800], 'port-xhdpi': [720, 1280], 'port-xxhdpi': [960, 1600], 'port-xxxhdpi': [1280, 1920] };
  for (const [d, [w, h]] of Object.entries(splashes)) await png(splashSVG(w, h), join(res, `drawable${d ? '-' + d : ''}`, 'splash.png'), { flatten: true });

  // iOS: one 1024 icon, full bleed without transparency (iOS rounds it); 2732 splash, cropped to fit by iOS
  const ios = join(ROOT, 'ios/App/App/Assets.xcassets');
  await png(iconSVG({ size: 1024, view: [12, 12, 84, 84] }), join(ios, 'AppIcon.appiconset/AppIcon-512@2x.png'), { flatten: true });
  for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    // iOS fills the screen with this square and crops it, so the content stays small and central
    await png(splashSVG(2732, 2732, 1500), join(ios, 'Splash.imageset', f), { flatten: true });
  }

  // web
  const pub = join(ROOT, 'public');
  writeFileSync(join(pub, 'favicon.svg'), iconSVG({ size: 64, view: [16, 16, 76, 76], shape: 'squircle' }));
  await png(iconSVG({ size: 180, view: [12, 12, 84, 84] }), join(pub, 'icons/apple-touch-icon.png'), { flatten: true });
  await png(iconSVG({ size: 192, view: [16, 16, 76, 76], shape: 'squircle' }), join(pub, 'icons/icon-192.png'));
  await png(iconSVG({ size: 512, view: [16, 16, 76, 76], shape: 'squircle' }), join(pub, 'icons/icon-512.png'));
  await png(iconSVG({ size: 512, view: [0, 0, 108, 108] }), join(pub, 'icons/icon-maskable-512.png'), { flatten: true });
  mkdirSync(join(pub, 'brand'), { recursive: true });
  writeFileSync(join(pub, 'brand/emblem.svg'), iconSVG({ size: 512, view: [18, 18, 72, 72], bg: false }));
  writeFileSync(join(pub, 'brand/icon.svg'), iconSVG({ size: 512, view: [16, 16, 76, 76], shape: 'squircle' }));
  writeFileSync(join(pub, 'brand/splash.svg'), splashSVG(1080, 1920));

  // the app draws the logo itself: paths in one generated module
  const w = O.wordmark.box;
  writeFileSync(join(ROOT, 'src/components/brandPaths.ts'), `// Generated by scripts/build-brand.mjs — do not edit.
/** The emblem on a 108-unit canvas: the drop, its inner line, and the star finial on its point. */
export const DROP = '${DROP}';
export const DROP_INNER = '${DROP_INNER}';
export const FINIAL = '${FINIAL}';
/** «قرآن» and «وسنّة» in Aref Ruqaa Bold (OFL-1.1), placed in the drop. */
export const CALLIGRAM: { d: string; transform: string }[] = ${JSON.stringify(CALLIGRAM)};
/** «قرآن وسنّة» on one line, Aref Ruqaa Bold, with its ink box as an SVG viewBox. */
export const WORDMARK = { d: '${O.wordmark.d}', viewBox: '${w.x1} ${w.y1 - 30} ${w.x2 - w.x1} ${w.y2 - w.y1 + 60}' };
`);
  console.log('brand assets written');
}

await main();

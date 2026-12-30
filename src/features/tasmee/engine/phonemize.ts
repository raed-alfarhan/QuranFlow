/**
 * Reference phonemiser for KFGQPC Uthmanic Hafs text (v18 encoding).
 *
 * Converts each word token into:
 *   - graphemes: base letter + its marks, with character offsets (for highlighting)
 *   - expected phonemes in a small canonical inventory:
 *       consonants: the Arabic letter itself (ء ب ت ث ج ح خ د ذ ر ز س ش ص ض ط ظ ع غ ف ق ك ل م ن ه و ي)
 *       short vowels: a i u     long vowels: aa ii uu
 *     each tied to the grapheme it comes from and flagged `optional` when Hafs
 *     allows it to be dropped (pause forms, alef wasla, ikhfa/idgham, silent-in-wasl letters).
 *
 * Encoding notes (verified on the full text):
 *   U+06E1 ۡ  sukun                         U+0652 ْ  letter NOT pronounced
 *   U+06E0 ۠  silent in continuation          U+0670 ٰ  dagger alef (long a)
 *   U+0653 ٓ  maddah (obligatory lengthening) U+06E5 ۥ / U+06E6 ۦ  silah (long u / long i)
 *   U+064B-D  tanween (clear)                 U+0657 ٗ / U+065E ٞ / U+0656 ٖ  tanween (hidden/merged)
 *   U+06E2 ۢ / U+06ED ۭ  iqlab (n → m)        U+0654/5  hamza above/below
 *   U+06D6–U+06DC, U+06DE ۞, U+06E9 ۩: pause/section/sajdah signs, not pronounced
 */

export type Phoneme = string;

export interface Grapheme {
  /** base character (letter, tatweel carrying hamza, …) */
  base: string;
  marks: string[];
  /** [start, end) offsets in the token string, for highlighting */
  start: number;
  end: number;
}

export type PhonemeKind = 'C' | 'V' | 'L'; // consonant, short vowel, long vowel

export interface ExpectedPhoneme {
  ph: Phoneme;
  kind: PhonemeKind;
  /** index of the grapheme this phoneme belongs to */
  g: number;
  optional?: boolean;
  /** acceptable alternatives (e.g. pause form of taa marbuta) */
  alts?: Phoneme[];
  /** role used to classify errors */
  role?: 'shadda' | 'tanween' | 'madd' | 'sukun-follows';
}

export interface WordModel {
  text: string;
  graphemes: Grapheme[];
  phonemes: ExpectedPhoneme[];
  /** true for tokens with no pronounced content (۞, pause signs) */
  silent: boolean;
}

const FATHA = '\u064E', DAMMA = '\u064F', KASRA = '\u0650';
const FATHATAN = ['\u064B', '\u0657'];
const DAMMATAN = ['\u064C', '\u065E'];
const KASRATAN = ['\u064D', '\u0656'];
const OPEN_TANWEEN = ['\u0657', '\u065E', '\u0656'];
const SHADDA = '\u0651';
const SUKUN = '\u06E1';
const NOT_PRONOUNCED = '\u0652';
const SILENT_IN_WASL = '\u06E0';
const DAGGER_ALEF = '\u0670';
const MADDAH = '\u0653';
const SMALL_WAW = '\u06E5', SMALL_YAA = '\u06E6', SMALL_HIGH_YAA = '\u06E7', SMALL_HIGH_NOON = '\u06E8';
const IQLAB = ['\u06E2', '\u06ED'];
const HAMZA_ABOVE = '\u0654', HAMZA_BELOW = '\u0655';
const TATWEEL = '\u0640';
const ALEF_WASLA = '\u0671';
const PAUSE_SIGNS = /[\u06D6-\u06DC\u06DE\u06E9]/;

const isBase = (c: string) => (c >= '\u0621' && c <= '\u064A') || c === ALEF_WASLA;

/** Map a written letter to the consonant it represents. */
function consonantOf(base: string): Phoneme | null {
  switch (base) {
    case 'أ': case 'إ': case 'ؤ': case 'ئ': case 'ء': return 'ء';
    case 'ة': return 'ت';
    case 'ى': return 'ي';
    case 'ا': case ALEF_WASLA: return null; // never a consonant by itself
    default: return base >= '\u0621' && base <= '\u064A' ? base : null;
  }
}

export function splitGraphemes(token: string): Grapheme[] {
  const out: Grapheme[] = [];
  const chars = [...token];
  let offset = 0;
  for (const c of chars) {
    const len = c.length;
    // Precomposed آ (U+0622) is alef + maddah; KFGQPC stores it decomposed, other sources may not.
    if (c === '\u0622') out.push({ base: 'ا', marks: [MADDAH], start: offset, end: offset + len });
    else if (isBase(c)) out.push({ base: c, marks: [], start: offset, end: offset + len });
    else if (out.length && !PAUSE_SIGNS.test(c)) {
      out[out.length - 1].marks.push(c);
      out[out.length - 1].end = offset + len;
    }
    offset += len;
  }
  return out;
}

const has = (g: Grapheme, m: string | string[]) => (Array.isArray(m) ? m.some((x) => g.marks.includes(x)) : g.marks.includes(m));
const shortVowel = (g: Grapheme): 'a' | 'i' | 'u' | null => (has(g, FATHA) ? 'a' : has(g, KASRA) ? 'i' : has(g, DAMMA) ? 'u' : null);
const tanween = (g: Grapheme): 'a' | 'i' | 'u' | null => (has(g, FATHATAN) ? 'a' : has(g, KASRATAN) ? 'i' : has(g, DAMMATAN) ? 'u' : null);

// ---------------- disjoined letters (al-ḥurūf al-muqaṭṭaʿa) ----------------
const LETTER_NAMES: Record<string, Phoneme[]> = {
  'ا': ['ء', 'a', 'ل', 'i', 'ف'],
  'ل': ['ل', 'aa', 'م'],
  'م': ['م', 'ii', 'م'],
  'ر': ['ر', 'aa'],
  'ص': ['ص', 'aa', 'د'],
  'ك': ['ك', 'aa', 'ف'],
  'ه': ['ه', 'aa'],
  'ي': ['ي', 'aa'],
  'ع': ['ع', 'a', 'ي', 'ن'],
  'ط': ['ط', 'aa'],
  'س': ['س', 'ii', 'ن'],
  'ح': ['ح', 'aa'],
  'ق': ['ق', 'aa', 'ف'],
  'ن': ['ن', 'uu', 'ن'],
};
const MUQATTAAT_SURAHS = new Set([2, 3, 7, 10, 11, 12, 13, 14, 15, 19, 20, 26, 27, 28, 29, 30, 31, 32, 36, 38, 40, 41, 42, 43, 44, 45, 46, 50, 68]);

export function isMuqattaat(token: string, surah: number, ayah: number, wordIndex: number): boolean {
  if (!MUQATTAAT_SURAHS.has(surah) || wordIndex !== 0 || ayah > 2) return false;
  if (ayah === 2 && surah !== 42) return false;
  const gs = splitGraphemes(token);
  return gs.length > 0 && gs.every((g) => !shortVowel(g) && !tanween(g) && !has(g, SHADDA));
}

function phonemizeMuqattaat(gs: Grapheme[]): ExpectedPhoneme[] {
  const out: ExpectedPhoneme[] = [];
  gs.forEach((g, i) => {
    for (const ph of LETTER_NAMES[g.base] ?? []) out.push({ ph, kind: ph === 'a' || ph === 'i' || ph === 'u' ? 'V' : ph.length === 2 ? 'L' : 'C', g: i, ...(ph.length === 2 ? { role: 'madd' as const } : {}) });
  });
  return out;
}

const LONG: Record<'a' | 'i' | 'u', Phoneme> = { a: 'aa', i: 'ii', u: 'uu' };

export interface WordContext {
  surah: number;
  ayah: number;
  wordIndex: number;
  /** first word of the recitation (alef wasla is then pronounced) */
  isFirst: boolean;
  /** last word of the ayah, or followed by a pause sign: final vowel may be dropped */
  pauseAfter: boolean;
  /** first grapheme of the following word (for assimilation rules) */
  next?: Grapheme;
}

/**
 * Phonemise one KFGQPC token. Pure function — exhaustively unit tested.
 */
export function phonemizeWord(text: string, ctx: WordContext): WordModel {
  const graphemes = splitGraphemes(text);
  if (!graphemes.length) return { text, graphemes, phonemes: [], silent: true };
  if (isMuqattaat(text, ctx.surah, ctx.ayah, ctx.wordIndex)) return { text, graphemes, phonemes: phonemizeMuqattaat(graphemes), silent: false };

  const out: ExpectedPhoneme[] = [];
  let prevVowel: 'a' | 'i' | 'u' | null = null;

  for (let i = 0; i < graphemes.length; i++) {
    const g = graphemes[i];
    const nextG = graphemes[i + 1] ?? ctx.next;
    const isLast = i === graphemes.length - 1;
    const v = shortVowel(g);
    const tw = tanween(g);

    // 1. Letters never pronounced (small rounded zero), and pause/section signs.
    if (has(g, NOT_PRONOUNCED)) { prevVowel = null; continue; }

    // 2. Alef wasla: pronounced only when starting from this word.
    if (g.base === ALEF_WASLA) {
      if (ctx.isFirst && i === 0) {
        // Starting vowel: u if the third letter carries damma (e.g. ٱدۡعُ → udʿu), otherwise i; "ٱل" → a.
        const isArticle = graphemes[1]?.base === 'ل' && (has(graphemes[1], SUKUN) || !shortVowel(graphemes[1]));
        const third = graphemes[2];
        const vowel = isArticle ? 'a' : third && has(third, DAMMA) ? 'u' : 'i';
        out.push({ ph: 'ء', kind: 'C', g: i, optional: true }, { ph: vowel, kind: 'V', g: i, optional: true });
      }
      prevVowel = null;
      continue;
    }

    // 3. Tatweel carrying a hamza (e.g. بِـُٔونِي) or small high noon.
    if (g.base === TATWEEL) {
      if (has(g, [HAMZA_ABOVE, HAMZA_BELOW])) {
        out.push({ ph: 'ء', kind: 'C', g: i });
        if (v) out.push({ ph: v, kind: 'V', g: i });
        prevVowel = v;
      } else if (has(g, SMALL_HIGH_NOON)) {
        out.push({ ph: 'ن', kind: 'C', g: i });
        if (v) out.push({ ph: v, kind: 'V', g: i });
        prevVowel = v;
      } else if (has(g, SMALL_HIGH_YAA)) {
        // e.g. ٱلنَّبِيِّـۧنَ , إِبۡرَٰهِـۧمَ : the preceding kasra becomes long.
        const prev = out[out.length - 1];
        if (prev && prev.kind === 'V' && prev.ph === 'i') Object.assign(prev, { ph: 'ii', kind: 'L', role: 'madd', g: i });
        else out.push({ ph: 'ii', kind: 'L', g: i, role: 'madd' });
        prevVowel = null;
      }
      continue;
    }

    // 4. Long-vowel carriers (madd letters) without their own vowel/sukun/shadda.
    const bare = !v && !tw && !has(g, SHADDA) && !has(g, SUKUN);
    if (bare) {
      const isAlef = g.base === 'ا' || g.base === 'ى';
      if (has(g, DAGGER_ALEF) && (g.base === 'و' || g.base === 'ى' || g.base === 'ي')) {
        // ٱلصَّلَوٰةَ , مُوسَىٰ : the carrier is read as a long ā after the fatha.
        const prev = out[out.length - 1];
        if (prev && prev.kind === 'V' && prev.ph === 'a') Object.assign(prev, { ph: 'aa', kind: 'L', role: 'madd', g: i });
        else out.push({ ph: 'aa', kind: 'L', g: i, role: 'madd' });
        prevVowel = null;
        continue;
      }
      if ((isAlef && prevVowel === 'a') || (g.base === 'و' && prevVowel === 'u') || ((g.base === 'ي' || g.base === 'ى') && prevVowel === 'i')) {
        // Replace the preceding short vowel by its long counterpart.
        const prev = out[out.length - 1];
        if (prev && prev.kind === 'V') {
          prev.ph = LONG[prevVowel];
          prev.kind = 'L';
          prev.role = 'madd';
          prev.g = i; // highlight the madd letter
        }
        prevVowel = null;
        continue;
      }
      if (isAlef) {
        // Alef after tanween fath (رَغَدٗا) or silent-in-wasl alef (أَنَا۠): the pause form lengthens it.
        if (has(g, SILENT_IN_WASL) || (ctx.pauseAfter && isLast)) {
          const prev = out[out.length - 1];
          if (prev && prev.kind === 'V' && prev.ph === 'a') out.push({ ph: 'aa', kind: 'L', g: i, optional: true, role: 'madd' });
        }
        prevVowel = null;
        continue;
      }
    }

    // 5. A consonant.
    const c = consonantOf(g.base);
    if (!c) { prevVowel = null; continue; }
    // Small meem: on a bare noon it turns the noon into m (مِنۢ بَعۡدِ); on a letter with a vowel it
    // marks tanween whose n becomes m (أَلِيمُۢ بِمَا , كَافِرِۭ بِهِۦ).
    const iqlabTanween = has(g, IQLAB) && !!v;
    const iqlab = has(g, IQLAB) && !v;
    const consonant: ExpectedPhoneme = { ph: iqlab ? 'م' : c, kind: 'C', g: i, ...(iqlab ? { alts: ['ن'] } : {}) };
    if (g.base === 'ة' && isLast && ctx.pauseAfter) consonant.alts = ['ه'];

    if (bare && !has(g, MADDAH) && !has(g, DAGGER_ALEF) && !has(g, SMALL_WAW) && !has(g, SMALL_YAA)) {
      // Unmarked consonant: assimilated into a following shadda (ٱلرَّحۡمَٰنِ, مِن رَّبِّهِمۡ, قَد تَّبَيَّنَ)
      // or hidden/partially merged (ikhfa, idgham naqis) — never a mistake to drop it.
      if (nextG && has(nextG, SHADDA)) { prevVowel = null; continue; }
      out.push({ ...consonant, optional: true });
      prevVowel = null;
      continue;
    }

    if (has(g, SHADDA)) {
      out.push({ ...consonant });
      out.push({ ...consonant, role: 'shadda' });
    } else {
      out.push(consonant);
    }

    const finalPause = isLast && ctx.pauseAfter;
    if (tw) {
      // Tanween: vowel + n. Pausing drops it (fath → long a via the following alef).
      const hidden = has(g, OPEN_TANWEEN);
      // Pausing on tanween fath gives a long ā (رَغَدٗا → raghadā).
      out.push({ ph: tw, kind: 'V', g: i, role: 'tanween', optional: finalPause, ...(tw === 'a' ? { alts: ['aa'] } : {}) });
      out.push({ ph: 'ن', kind: 'C', g: i, role: 'tanween', optional: finalPause || hidden, ...(hidden ? { alts: ['م'] } : {}) });
      prevVowel = null;
      continue;
    }
    if (v && iqlabTanween) {
      out.push({ ph: v, kind: 'V', g: i, role: 'tanween', optional: finalPause });
      out.push({ ph: 'م', kind: 'C', g: i, role: 'tanween', optional: true, alts: ['ن'] });
      prevVowel = null;
      continue;
    }
    if (v) {
      const long = has(g, DAGGER_ALEF) || has(g, SMALL_WAW) || has(g, SMALL_YAA);
      if (long) {
        // Dagger alef / silah lengthen the vowel (ٱلرَّحۡمَٰنِ, بِهِۦ). Silah is dropped at a pause.
        out.push({ ph: LONG[v], kind: 'L', g: i, role: 'madd', optional: finalPause });
        prevVowel = null;
      } else {
        out.push({ ph: v, kind: 'V', g: i, optional: finalPause });
        prevVowel = v;
      }
      continue;
    }
    if (has(g, DAGGER_ALEF)) {
      out.push({ ph: 'aa', kind: 'L', g: i, role: 'madd' });
      prevVowel = null;
      continue;
    }
    // Sukun (explicit, or implied before a madd sign): next phoneme must not be a vowel.
    if (has(g, SUKUN)) out[out.length - 1].role = out[out.length - 1].role ?? 'sukun-follows';
    prevVowel = null;
  }

  return { text, graphemes, phonemes: out, silent: out.length === 0 };
}

/** Pause signs after which stopping is permitted (ۖ ۗ ۚ ۛ ۘ) — not ۙ (stopping prohibited). */
export function allowsPause(token: string) {
  return /[\u06D6\u06D7\u06DA\u06DB\u06D8]/.test(token);
}

export interface RangeModel {
  words: (WordModel & { surah: number; ayah: number; index: number; key: string })[];
}

/**
 * Build the reference model for an ayah range. `ayahs` lists the KFGQPC tokens of each ayah
 * WITHOUT the ayah-number token.
 */
export function buildRangeModel(surah: number, ayahs: { ayah: number; tokens: string[] }[]): RangeModel {
  const words: RangeModel['words'] = [];
  ayahs.forEach(({ ayah, tokens }, ai) => {
    tokens.forEach((t, wi) => {
      const nextTok = tokens[wi + 1] ?? ayahs[ai + 1]?.tokens[0];
      const nextG = nextTok ? splitGraphemes(nextTok)[0] : undefined;
      const isLastOfAyah = wi === tokens.length - 1;
      const m = phonemizeWord(t, {
        surah,
        ayah,
        wordIndex: wi,
        // Reciters may start any ayah fresh after a pause, so alef wasla is accepted at every ayah start.
        isFirst: (ai === 0 && wi === 0) || wi === 0 || (wi > 0 && allowsPause(tokens[wi - 1])),
        pauseAfter: isLastOfAyah || allowsPause(t),
        next: isLastOfAyah ? undefined : nextG,
      });
      words.push({ ...m, surah, ayah, index: wi, key: `${surah}:${ayah}` });
    });
  });
  return { words };
}

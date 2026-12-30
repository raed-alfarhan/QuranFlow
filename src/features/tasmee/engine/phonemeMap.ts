/**
 * Maps the acoustic model's token names onto SANAD's canonical phoneme inventory
 * (Arabic consonant letters + a i u aa ii uu).
 *
 * TajweedFormer exposes its vocabulary at runtime (model.tokens: 38 names incl. blank
 * and word bar). Its exact naming scheme is not documented publicly, so the mapping is:
 *   1. an explicit override file  public/tajweedformer/phoneme-map.json  { "<name>": "<canonical>" | null }
 *      (null = ignore the token), generated once from the model's vocabulary; then
 *   2. built-in tables for the common conventions (Arabic letters, Buckwalter, IPA, Latin names).
 * Tokens that cannot be mapped are reported by `unmapped()` and shown in the diagnostics
 * screen; they are ignored rather than guessed, so they can never create false mistakes.
 */
import type { Phoneme } from './phonemize';

const ARABIC = 'ءبتثجحخدذرزسشصضطظعغفقكلمنهوي';

const BUCKWALTER: Record<string, string> = {
  "'": 'ء', '>': 'ء', '<': 'ء', '&': 'ء', '}': 'ء', b: 'ب', t: 'ت', v: 'ث', j: 'ج', H: 'ح', x: 'خ', d: 'د', '*': 'ذ', r: 'ر', z: 'ز',
  s: 'س', $: 'ش', S: 'ص', D: 'ض', T: 'ط', Z: 'ظ', E: 'ع', g: 'غ', f: 'ف', q: 'ق', k: 'ك', l: 'ل', m: 'م', n: 'ن', h: 'ه', w: 'و', y: 'ي',
  p: 'ت', // taa marbuta
};

const IPA: Record<string, string> = {
  'ʔ': 'ء', b: 'ب', t: 'ت', 'θ': 'ث', 'dʒ': 'ج', 'ʒ': 'ج', 'ħ': 'ح', x: 'خ', 'χ': 'خ', d: 'د', 'ð': 'ذ', r: 'ر', z: 'ز', s: 'س', 'ʃ': 'ش',
  'sˤ': 'ص', 'dˤ': 'ض', 'tˤ': 'ط', 'ðˤ': 'ظ', 'zˤ': 'ظ', 'ʕ': 'ع', 'ɣ': 'غ', 'ʁ': 'غ', f: 'ف', q: 'ق', k: 'ك', l: 'ل', 'ɫ': 'ل', m: 'م',
  n: 'ن', h: 'ه', w: 'و', j: 'ي',
};

const LATIN_NAMES: Record<string, string> = {
  hamza: 'ء', alif: 'ء', ba: 'ب', ta: 'ت', tha: 'ث', jim: 'ج', jeem: 'ج', ha: 'ح', hha: 'ح', kha: 'خ', dal: 'د', dhal: 'ذ', thal: 'ذ',
  ra: 'ر', zay: 'ز', zain: 'ز', sin: 'س', seen: 'س', shin: 'ش', sheen: 'ش', sad: 'ص', saad: 'ص', dad: 'ض', daad: 'ض', tah: 'ط', taa: 'ط',
  zah: 'ظ', dhaa: 'ظ', ain: 'ع', ayn: 'ع', ghain: 'غ', ghayn: 'غ', fa: 'ف', qaf: 'ق', kaf: 'ك', lam: 'ل', mim: 'م', meem: 'م', nun: 'ن',
  noon: 'ن', heh: 'ه', haa: 'ه', waw: 'و', ya: 'ي', yaa: 'ي',
};

const VOWELS: Record<string, string> = {
  a: 'a', i: 'i', u: 'u', aa: 'aa', ii: 'ii', uu: 'uu', 'a:': 'aa', 'i:': 'ii', 'u:': 'uu', 'aː': 'aa', 'iː': 'ii', 'uː': 'uu',
  A: 'aa', I: 'ii', U: 'uu', fatha: 'a', kasra: 'i', damma: 'u', '\u064E': 'a', '\u0650': 'i', '\u064F': 'u',
};

let overrides: Record<string, string | null> | null = null;
const unmappedNames = new Set<string>();

export async function loadPhonemeOverrides(): Promise<void> {
  if (overrides) return;
  try {
    const res = await fetch(import.meta.env.BASE_URL + 'tajweedformer/phoneme-map.json');
    overrides = res.ok ? await res.json() : {};
  } catch {
    overrides = {};
  }
}

/** Returns the canonical phoneme(s) for a model token, or [] to ignore it. */
export function mapToken(name: string): Phoneme[] {
  if (overrides && name in overrides) {
    const v = overrides[name];
    return v == null ? [] : v.split(' ').filter(Boolean);
  }
  const n = name.trim();
  if (VOWELS[n]) return [VOWELS[n]];
  if (n.length === 1 && ARABIC.includes(n)) return [n];
  if (IPA[n]) return [IPA[n]];
  // geminated IPA consonant, e.g. "bː" / "b:"
  const gem = n.match(/^(.+?)[ːː:]$/);
  if (gem && (IPA[gem[1]] || BUCKWALTER[gem[1]])) {
    const c = IPA[gem[1]] ?? BUCKWALTER[gem[1]];
    return [c, c];
  }
  if (BUCKWALTER[n]) return [BUCKWALTER[n]];
  const lower = n.toLowerCase();
  if (LATIN_NAMES[lower]) return [LATIN_NAMES[lower]];
  unmappedNames.add(name);
  return [];
}

export function unmapped(): string[] {
  return [...unmappedNames];
}

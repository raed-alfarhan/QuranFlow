/**
 * Arabic normalisation for SEARCH ONLY. Displayed Quran text is never normalised.
 * Handles both imlaei (simple) text and Uthmani text typed or pasted by users.
 */
const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]/g; // harakat, Quranic marks, superscript alef
const TATWEEL = /\u0640/g;

export function normalizeArabic(input: string): string {
  return input
    .normalize('NFC')
    .replace(/\u0671/g, '\u0627') // alef wasla -> alef
    .replace(/[\u0622\u0623\u0625\u0672\u0673]/g, '\u0627') // alef variants -> alef
    .replace(/\u0649/g, '\u064A') // alef maqsura -> yaa
    .replace(/\u06CC/g, '\u064A') // farsi yeh -> yaa
    .replace(/\u0629/g, '\u0647') // taa marbuta -> haa
    .replace(/[\u0624]/g, '\u0648') // waw hamza -> waw
    .replace(/[\u0626]/g, '\u064A') // yaa hamza -> yaa
    .replace(/\u06A9/g, '\u0643') // keheh -> kaf
    .replace(DIACRITICS, '')
    .replace(TATWEEL, '')
    .replace(/\u0621/g, '') // standalone hamza: spelled inconsistently
    .replace(/[^\u0621-\u064A\s]/g, ' ') // drop digits, ornaments, punctuation
    .replace(/\s+/g, ' ')
    .trim();
}

export function isArabicQuery(q: string): boolean {
  return /[\u0600-\u06FF]/.test(q);
}

/** Lower-case, accent-insensitive normalisation for translation search. */
export function normalizeLatin(input: string): string {
  return input.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

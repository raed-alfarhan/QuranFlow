export interface Reciter {
  /** everyayah.com folder (verified to serve 001001 … 114006) */
  id: string;
  ar: string;
  en: string;
  style: 'murattal' | 'mujawwad' | 'muallim';
}

export const RECITERS: Reciter[] = [
  { id: 'Husary_128kbps', ar: 'محمود خليل الحصري', en: 'Mahmoud Khalil Al-Husary', style: 'murattal' },
  { id: 'Husary_Muallim_128kbps', ar: 'الحصري (المصحف المعلّم)', en: 'Al-Husary (teaching, with repetition)', style: 'muallim' },
  { id: 'Minshawy_Murattal_128kbps', ar: 'محمد صديق المنشاوي', en: 'Muhammad Siddiq Al-Minshawi', style: 'murattal' },
  { id: 'Abdul_Basit_Murattal_192kbps', ar: 'عبد الباسط عبد الصمد', en: 'Abdul Basit Abdus Samad', style: 'murattal' },
  { id: 'Alafasy_128kbps', ar: 'مشاري راشد العفاسي', en: 'Mishary Rashid Alafasy', style: 'murattal' },
  { id: 'Abdurrahmaan_As-Sudais_192kbps', ar: 'عبد الرحمن السديس', en: 'Abdur-Rahman As-Sudais', style: 'murattal' },
  { id: 'Saood_ash-Shuraym_128kbps', ar: 'سعود الشريم', en: 'Saud Ash-Shuraim', style: 'murattal' },
  { id: 'MaherAlMuaiqly128kbps', ar: 'ماهر المعيقلي', en: 'Maher Al-Muaiqly', style: 'murattal' },
  { id: 'Ghamadi_40kbps', ar: 'سعد الغامدي', en: 'Saad Al-Ghamdi', style: 'murattal' },
  { id: 'Hudhaify_128kbps', ar: 'علي الحذيفي', en: 'Ali Al-Hudhaifi', style: 'murattal' },
  { id: 'Muhammad_Ayyoub_128kbps', ar: 'محمد أيوب', en: 'Muhammad Ayyub', style: 'murattal' },
  { id: 'Abu_Bakr_Ash-Shaatree_128kbps', ar: 'أبو بكر الشاطري', en: 'Abu Bakr Ash-Shatri', style: 'murattal' },
  { id: 'Yasser_Ad-Dussary_128kbps', ar: 'ياسر الدوسري', en: 'Yasser Ad-Dossari', style: 'murattal' },
  { id: 'Nasser_Alqatami_128kbps', ar: 'ناصر القطامي', en: 'Nasser Al-Qatami', style: 'murattal' },
  { id: 'Hani_Rifai_192kbps', ar: 'هاني الرفاعي', en: 'Hani Ar-Rifai', style: 'murattal' },
  { id: 'Ahmed_ibn_Ali_al-Ajamy_128kbps_ketaballah.net', ar: 'أحمد بن علي العجمي', en: 'Ahmad Al-Ajmi', style: 'murattal' },
];

export function reciterById(id: string): Reciter {
  return RECITERS.find((r) => r.id === id) ?? RECITERS[0];
}

/** Proper names: Arabic script for Arabic/Urdu UIs, Latin transliteration otherwise. */
export function reciterName(r: Reciter, lang: string): string {
  return lang === 'ar' || lang === 'ur' ? r.ar : r.en;
}

export function ayahFile(surah: number, ayah: number) {
  return `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
}

export function remoteAyahUrl(reciter: string, surah: number, ayah: number) {
  return `https://everyayah.com/data/${reciter}/${ayahFile(surah, ayah)}`;
}

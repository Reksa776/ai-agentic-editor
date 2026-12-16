import type { SceneMotif, SceneSpec } from '../types/timeline';

/**
 * Topic → scene backdrop.
 *
 * A footage-free option used to fall back to one fixed indigo/pink gradient (and the bundled
 * "backdrop plates" were gradients too), which is exactly what made every vertical edit read as the
 * same template. Here the brief's own subject picks a palette and a drawing motif, and the Remotion
 * renderer animates those layers with slow parallax for the whole duration.
 *
 * Everything is deterministic and offline: no image generation, no network, no new asset files. The
 * result is stored on the timeline (`scene`) so preview and MP4 render agree frame for frame.
 */

type SceneRecipe = { motif: SceneMotif; keywords: RegExp; bg: [string, string]; glow: [string, string]; accent: string };

/**
 * Ordered most-specific first: fitness before health, money before business, so "latihan otot" does
 * not turn into a generic health card and "investasi" wins over "strategi".
 */
const RECIPES: SceneRecipe[] = [
  // Story genres come first: "film animasi kelas bioskop" is a fantasy brief, not a school lesson.
  {
    motif: 'default',
    keywords: /\b(?:fantasy|fantasi|naga|dragon|ksatria|knight|kerajaan|kingdom|kastil|castle|pedang|sword|legenda|legend|mitos|myth|epic|epik|perang|war|pertempuran|battle|medieval|abad pertengahan)\b/i,
    bg: ['#1a0508', '#070103'],
    glow: ['#dc2626', '#f97316'],
    accent: '#fca5a5',
  },
  {
    motif: 'default',
    keywords: /\b(?:horor|horror|hantu|ghost|seram|mistis|misteri|mystery|kutukan|curse|gelap|dark)\b/i,
    bg: ['#0b0d12', '#020304'],
    glow: ['#64748b', '#a3e635'],
    accent: '#cbd5e1',
  },
  {
    motif: 'default',
    keywords: /\b(?:sejarah|history|historis|kolonial|kemerdekaan|pahlawan|kerajaan nusantara|majapahit|sriwijaya|asal-usul|asal usul|dokumenter)\b/i,
    bg: ['#1c140a', '#080603'],
    glow: ['#d97706', '#b45309'],
    accent: '#fcd34d',
  },
  {
    motif: 'fitness',
    keywords: /\b(?:olahraga|olah\s*raga|gym|workout|latihan|fitness|otot|otot|angkat\s*beban|lari|jogging|yoga|stretching|kardio|kalistenik|sixpack|diet\s+otot|recovery|push\s*up|squat)\b/i,
    bg: ['#1b0a12', '#0a0407'],
    glow: ['#fb7185', '#f97316'],
    accent: '#fda4af',
  },
  {
    motif: 'health',
    keywords: /\b(?:kesehatan|kesehatan|sehat|sakit|diet|gizi|nutrisi|vitamin|tidur|insomnia|stres|stress|mental|dokter|obat|imun|imunitas|kulit|rambut|kebiasaan\s+sehat|health|healthy|sleep|anxiety|wellness)\b/i,
    bg: ['#081a16', '#040d0b'],
    glow: ['#34d399', '#22d3ee'],
    accent: '#6ee7b7',
  },
  {
    motif: 'food',
    keywords: /\b(?:makanan|masakan|masak|resep|recipe|kuliner|kopi|teh|kue|cake|roti|nasi|mie|ayam|daging|sayur|buah|camilan|minuman|dapur|food|cook(?:ing)?|coffee|dish|meal)\b/i,
    bg: ['#1c0f08', '#0b0603'],
    glow: ['#fb923c', '#f43f5e'],
    accent: '#fdba74',
  },
  {
    motif: 'money',
    keywords: /\b(?:uang|keuangan|finansial|finance|investasi|invest|saham|reksa\s*dana|crypto|kripto|tabungan|menabung|budget|anggaran|gaji|utang|hutang|pajak|cashflow|omzet|profit|laba|ekonomi|money|saving|salary|income|debt)\b/i,
    bg: ['#1a1206', '#0a0703'],
    glow: ['#f59e0b', '#facc15'],
    accent: '#fbbf24',
  },
  {
    motif: 'tech',
    keywords: /\b(?:teknologi|teknologi|ai|artificial\s+intelligence|kecerdasan\s+buatan|aplikasi|app|software|aplikasi|pemrograman|coding|koding|programmer|developer|data|internet|digital|gadget|android|iphone|hp|komputer|laptop|server|cloud|robot|otomasi|cyber|tech)\b/i,
    bg: ['#0b1224', '#05070f'],
    glow: ['#22d3ee', '#6366f1'],
    accent: '#67e8f9',
  },
  {
    motif: 'travel',
    keywords: /\b(?:perjalanan|travel|wisata|liburan|jalan-jalan|jalan\s*jalan|destinasi|pantai|gunung|pulau|tiket|hotel|backpacker|hiking|camping|trip|holiday|vacation)\b/i,
    bg: ['#071726', '#030a10'],
    glow: ['#38bdf8', '#a78bfa'],
    accent: '#7dd3fc',
  },
  {
    motif: 'education',
    keywords: /\b(?:belajar|pembelajaran|sekolah|kuliah|siswa|murid|guru|dosen|ujian|bahasa|kursus|buku|kelas|mahasiswa|pendidikan|edukasi|study|learn(?:ing)?|school|course|exam|language|education)\b/i,
    bg: ['#12102a', '#06050f'],
    glow: ['#818cf8', '#22d3ee'],
    accent: '#a5b4fc',
  },
  {
    motif: 'creative',
    // Production words ("video", "editing", "content") are NOT subject keywords: almost every brief
    // contains them, and matching them funnelled every scene into the same fuchsia 'creative' look.
    keywords: /\b(?:desain|design|fotografi|foto|seni|musik|kreatif|creative|warna|branding\s+visual|ilustrasi|art|photography|cinema)\b/i,
    bg: ['#1a0b1e', '#0a0410'],
    glow: ['#e879f9', '#f472b6'],
    accent: '#f0abfc',
  },
  {
    motif: 'business',
    keywords: /\b(?:bisnis|business|usaha|umkm|wirausaha|startup|marketing|pemasaran|penjualan|jualan|sales|strategi|produktivitas|produktivitas|karier|karir|kerja|pekerjaan|produktif|productivity|career|brand|leadership|manajemen)\b/i,
    bg: ['#0d1520', '#04080d'],
    glow: ['#60a5fa', '#34d399'],
    accent: '#93c5fd',
  },
];

const DEFAULT_RECIPE: SceneRecipe = {
  motif: 'default',
  keywords: /$^/,
  bg: ['#141024', '#06050d'],
  glow: ['#8b5cf6', '#22d3ee'],
  accent: '#c4b5fd',
};

/**
 * Neutral palettes for a brief whose subject matches no recipe. Picking one of three by the brief's
 * own seed keeps unrelated topics from sharing the exact same default backdrop.
 */
const DEFAULT_VARIANTS: Array<Pick<SceneRecipe, 'bg' | 'glow' | 'accent'>> = [
  { bg: ['#141024', '#06050d'], glow: ['#8b5cf6', '#22d3ee'], accent: '#c4b5fd' },
  { bg: ['#0f1418', '#050709'], glow: ['#64748b', '#34d399'], accent: '#a7f3d0' },
  { bg: ['#1a1014', '#070506'], glow: ['#fb7185', '#f59e0b'], accent: '#fecdd3' },
];

/**
 * Words that describe the deliverable, not the subject. "Create a vertical video about debt" is about
 * debt, so production vocabulary must never choose the visual (it used to match every brief).
 */
const PRODUCTION_NOISE = /\b(?:video|videos|reels?|tiktok|shorts?|explainer|motion\s*graphics?|graphic|animasi|animation|cartoon|kartun|voice[\s-]?over|voiceover|narration|narasi|lip\s*sync|footage|b-?roll|klip|clip|durasi|duration|detik|seconds?|secs?|vertical|vertikal|9:16|hook|cta|engaging|viral|konten|content)\b/gi;

const subjectText = (value: string): string => value.replace(PRODUCTION_NOISE, ' ');

/** Stable FNV-1a hash so one brief always compiles to the same scene. */
function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

export function detectSceneMotif(text: string): SceneMotif {
  return (RECIPES.find((recipe) => recipe.keywords.test(subjectText(text))) || DEFAULT_RECIPE).motif;
}

export type ScenePlanInput = {
  brief: string;
  /** Topic/subject already resolved by the narration planner (weighted first). */
  topic?: string;
  variant: 'opsi-1' | 'opsi-2';
};

/**
 * Pick the backdrop for one option. The two options carry a different seed and swap the glow order,
 * so Opsi 1 and Opsi 2 never open on the same colour field even for the same topic.
 */
export function planScene(input: ScenePlanInput): SceneSpec {
  const topic = subjectText(input.topic || '');
  const brief = subjectText(input.brief);
  // The narration's topic wins over the raw brief, so a long prompt's stray word cannot repaint the
  // scene; production vocabulary is stripped from both before matching.
  const recipe = RECIPES.find((entry) => topic && entry.keywords.test(topic))
    || RECIPES.find((entry) => entry.keywords.test(brief))
    || DEFAULT_RECIPE;
  const seed = hash(`${input.brief}|${input.topic || ''}|${input.variant}`);
  const energetic = input.variant === 'opsi-2';
  const palette = recipe === DEFAULT_RECIPE ? DEFAULT_VARIANTS[seed % DEFAULT_VARIANTS.length] : recipe;
  const glow: [string, string] = energetic ? [palette.glow[1], palette.glow[0]] : palette.glow;
  return {
    motif: recipe.motif,
    bg: palette.bg,
    glow,
    accent: palette.accent,
    seed: Number(((seed % 1000) / 1000).toFixed(3)),
  };
}

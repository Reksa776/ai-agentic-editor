import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  normalizeTimeline,
  timelineDurationFrames,
  type AudioClip,
  type CaptionClip,
  type CaptionStyle,
  type Timeline,
} from '../types/timeline';
import { executableSearchPath, resolveExecutable } from './executables';
import { projectFilePath } from './projects';

/**
 * AI Voice Over pipeline.
 *
 * 1. `planVoiceOverScript` turns the user brief into a short narration script (deterministic, so it
 *    works with or without an LLM).
 * 2. `synthesizeVoiceOver` renders it with the first configured provider (Google AI Studio Gemini
 *    TTS / Edge TTS / OpenAI / ElevenLabs / local HTTP) and always falls back to the next one and
 *    finally to a generated placeholder WAV, so a missing API key or a rate-limited request can
 *    never crash a generation.
 * 3. `captionClipsForScript` and `attachVoiceOverToTimeline` fit captions/overlays/audio to the real
 *    narration length so nothing is cut off.
 */

export const MAX_VOICE_SCRIPT_CHARS = 4000;

export type VoiceOverLanguage = 'id' | 'en';
export type VoiceOverStyle = 'hangat' | 'energik' | 'formal';
/** `calm` is the slow long-take read: slower rate, shorter sentences, a pause between points. */
export type VoiceOverPace = 'auto' | 'calm';
export type VoiceOverProvider = 'gemini' | 'edge' | 'openai' | 'elevenlabs' | 'local' | 'placeholder';
export type VoiceOverVariant = 'opsi-1' | 'opsi-2';

export type VoiceOverSettings = {
  enabled: boolean;
  language: VoiceOverLanguage;
  style: VoiceOverStyle;
  /** Optional narration pace, set by a style preset (defaults to `auto`). */
  pace?: VoiceOverPace;
  /** Optional user-written narration. Empty means "let the AI Director write it". */
  script: string;
};

export type VoiceOverAsset = {
  /** Project-relative path, e.g. `voiceover/opsi-1-openai-a1b2c3d4e5.mp3`. */
  src: string;
  provider: VoiceOverProvider;
  language: VoiceOverLanguage;
  style: VoiceOverStyle;
  voice: string;
  script: string;
  durationSec: number;
  /** `auto` = narration written from the prompt; `manual` = the user's own script. */
  scriptSource: 'auto' | 'manual';
  /** True when the audio is the generated placeholder instead of real speech. */
  synthetic: boolean;
  warning?: string;
};

export type VoiceOverBeats = {
  hook: string;
  callout: string;
  emphasis: string;
  /** Up to three short numbered beats from the script (poin 1/2/3) for the `steps` overlay. */
  points: string[];
  /** Opening title (the spoken hook question, e.g. "Butter suhu ruang?"), when the script has one. */
  title?: string;
  /** The brief's own call to action, so the closing card shows it instead of a generic line. */
  cta?: string;
};

const LANGUAGE_LABEL: Record<VoiceOverLanguage, string> = { id: 'Indonesia', en: 'English' };
export const VOICE_OVER_LANGUAGES = Object.keys(LANGUAGE_LABEL) as VoiceOverLanguage[];
export const VOICE_OVER_STYLES: VoiceOverStyle[] = ['hangat', 'energik', 'formal'];

/** Default narration speed used to budget a script against the scene length. */
const WORDS_PER_SECOND = 2.35;
/** Spoken words per second for a calm read, pauses included (see `planVoiceOverScript`). */
export const CALM_WORDS_PER_SECOND = { id: 1.5, en: 2.1 } as const;

export function normalizeVoiceOverSettings(value: unknown): VoiceOverSettings {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const language: VoiceOverLanguage = raw.language === 'en' ? 'en' : 'id';
  const style: VoiceOverStyle = raw.style === 'energik' || raw.style === 'formal' ? raw.style : 'hangat';
  const script = typeof raw.script === 'string' ? raw.script.trim().slice(0, MAX_VOICE_SCRIPT_CHARS) : '';
  const pace: VoiceOverPace = raw.pace === 'calm' ? 'calm' : 'auto';
  // Voice Over is on by default: the generator's job is motion graphic + cartoon + narration.
  return { enabled: raw.enabled !== false, language, style, script, pace };
}

/**
 * Indonesian vs English markers. The brief is the source of truth for the spoken language, so a
 * stale client setting (`language: 'en'`) can never turn an Indonesian brief into an English read.
 */
const INDONESIAN_MARKERS = /\b(?:yang|dan|atau|dengan|untuk|agar|supaya|dari|pada|dalam|ini|itu|adalah|tidak|bisa|boleh|kamu|kalian|kita|kami|saya|aku|anda|cara|akan|sudah|belum|lebih|paling|juga|karena|kalau|jika|saat|ketika|kenapa|bagaimana|mengapa|tapi|tetapi|namun|jadi|masih|hanya|semua|setiap|tanpa|antara|serta|para|banyak|penting|awal|akhir|buat|bikin|tentang|mengenai|pakai|memakai|sekarang|orang|anak|hari|waktu|hal|poin|contoh|langkah|manfaat|gejala|tips|simpan|ikuti|tonton|pahami|kenali|tangani|hindari|pilih|jangan|di|ke)\b/gi;
const INDONESIAN_SUFFIX = /\b[a-z]{4,}(?:nya|lah|kah|pun)\b/gi;
const INDONESIAN_PREFIX = /\b(?:meng|meny|mem|men|ber|ter|peng|peny|pem|pen|per)[a-z]{4,}\b/gi;
const ENGLISH_MARKERS = /\b(?:the|and|or|with|for|this|that|these|those|is|are|was|were|you|your|we|our|they|their|it|how|why|what|when|where|which|from|to|of|in|on|at|about|can|will|should|must|do|does|did|not|don't|doesn't|tips|step|steps|guide|learn|know|need|make|using|use|save|share|watch|avoid|spot|handle|right)\b/gi;

/** Scripts of two or more clear markers win; a short or mixed sample stays undecided (`null`). */
export function detectScriptLanguage(text: string): VoiceOverLanguage | null {
  const sample = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}'’-]+/gu, ' ')} `;
  const count = (pattern: RegExp) => (sample.match(pattern) || []).length;
  const idScore = count(INDONESIAN_MARKERS) + count(INDONESIAN_SUFFIX) + count(INDONESIAN_PREFIX);
  const enScore = count(ENGLISH_MARKERS);
  if (idScore >= 2 && idScore >= enScore) return 'id';
  if (enScore >= 2 && enScore >= idScore * 1.5) return 'en';
  return null;
}

/**
 * Spoken language of a generation: a typed script wins, then the brief's own language, then the
 * requested setting (Indonesian by default). An Indonesian brief is always read in Bahasa Indonesia.
 */
export function resolveVoiceOverLanguage(
  brief: string,
  requested: VoiceOverLanguage = 'id',
  manualScript = '',
): VoiceOverLanguage {
  if (manualScript.trim()) {
    const spoken = detectScriptLanguage(manualScript);
    if (spoken) return spoken;
  }
  return detectScriptLanguage(brief) ?? requested;
}

function words(text: string): string[] {
  return text.split(/\s+/).map((word) => word.trim()).filter(Boolean);
}

function shorten(value: string, maxWords: number): string {
  const parts = words(value);
  if (parts.length <= maxWords) return parts.join(' ');
  return `${parts.slice(0, maxWords).join(' ')}…`;
}

const FILLER_WORDS = new Set([
  'dan', 'atau', 'dengan', 'yang', 'untuk', 'agar', 'supaya', 'dari', 'pada', 'ini', 'itu', 'adalah', 'juga', 'saja',
  'dalam', 'di', 'ke', 'saat', 'ketika', 'awal', 'akhir', 'utama', 'kuat', 'menarik', 'jelas', 'singkat', 'padat',
  'cepat', 'santai', 'profesional', 'lucu', 'seru',
  'the', 'and', 'or', 'with', 'for', 'to', 'of', 'in', 'on', 'a', 'an', 'this', 'that', 'is', 'are',
]);

function meaningfulWords(clause: string): number {
  return words(clause).filter((word) => {
    const clean = word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return clean.length >= 2 && !FILLER_WORDS.has(clean);
  }).length;
}

const plainWord = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Only function words may trail a clause. A content word that doubles as instruction noise ("awal",
 * "utama", "jelas") carries meaning at the end of a point — stripping it turned "Kenali gejalanya
 * sejak awal" into "… sejak".
 */
const TRAILING_FILLERS = new Set([
  'dan', 'dengan', 'yang', 'untuk', 'agar', 'supaya', 'dari', 'pada', 'di', 'ke', 'saat', 'ketika',
  'atau', 'ini', 'itu', 'dalam', 'tentang', 'mengenai', 'the', 'and', 'or', 'with', 'for', 'to', 'of', 'in', 'on', 'a', 'an',
]);

/** Drop "dalam", "dan", "kuat" style filler left at the edges of an instruction clause. */
function trimFillers(clause: string): string {
  const parts = words(clause);
  while (parts.length && FILLER_WORDS.has(plainWord(parts[0]))) parts.shift();
  while (parts.length && TRAILING_FILLERS.has(plainWord(parts[parts.length - 1]))) parts.pop();
  return parts.join(' ').replace(/^[\s"'“”«».,;:]+|[\s"'“”«».,;:]+$/g, '').trim();
}

function splitClauses(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?,;:])\s+|[\n;]+|\s+[-–—]\s+/)
    .map((clause) => trimFillers(clause.replace(/^[\s"'“”«».,;:]+|[\s"'“”«».,;:]+$/g, '').trim()))
    .filter((clause) => words(clause).length >= 2 && meaningfulWords(clause) >= 1);
}

/**
 * Fictional story framing ("alkisah", "suatu hari", "once upon a time") that makes narration sound
 * like an invented plot instead of the user's actual message.
 */
const STORY_FRAMING = /\b(?:alkisah|pada\s+zaman\s+dahulu|zaman\s+dahulu|suatu\s+hari|di\s+sebuah\s+(?:desa|kota|negeri|dunia|tempat)|di\s+suatu\s+(?:hari|tempat)|ceritanya|konon|once\s+upon\s+a\s+time|in\s+a\s+world|long\s+ago|bayangkan(?:lah)?|imagine\s+that)\b/gi;

/** Strip production instructions from the brief so only the actual topic remains. */
function narrationSource(brief: string): string {
  return brief
    .replace(/["“”'`]/g, ' ')
    .replace(/[+|•·/\\<>[\]{}]+/g, ' ')
    .replace(/[–—]/g, ' ')
    .replace(/\b(?:tolong|mohon|buatkan|buatlah|buat|make|create|build|produce|generate|explain|explaining|describe)\b/gi, ' ')
    .replace(/\b(?:video|explainer|reels?|tiktok|shorts?|slideshow)\b/gi, ' ')
    .replace(/\b(?:motion\s*graphics?|animasi\s+kartun|animasi|kartun|cartoons?|voice\s*over|voiceover|narasi|tts)\b/gi, ' ')
    .replace(/\b(?:tanpa\s+footage|footage|b-?roll|klip|clip)\b/gi, ' ')
    .replace(/\b(?:durasi\s*)?\d+(?:[.,]\d+)?\s*(?:detik|menit|seconds?|secs?|minutes?|mins?)\b/gi, ' ')
    .replace(/\b(?:caption|subtitle|overlay|hook|cta|9:16|vertikal)\b/gi, ' ')
    .replace(STORY_FRAMING, ' ')
    .replace(/\b(?:dengan|yang|untuk|agar|supaya|menjelaskan|jelaskan|mengenai|tentang|berisi|about|regarding)\b/gi, ' ')
    .replace(/\b(?:di\s+awal|di\s+akhir|\d+\s+poin(?:\s+utama)?|poin\s+utama)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .trim();
}

function endSentence(value: string): string {
  const cleaned = value.replace(/[\s,;:]+$/, '').trim();
  if (!cleaned) return cleaned;
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

/** Spoken sentences start with a capital letter, even when the prompt point is lowercase. */
function capitalize(value: string): string {
  const trimmed = value.trim();
  return trimmed ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}` : trimmed;
}

const LEAD_IN = /^\s*(?:tolong|mohon|bikinkan|buatkan|buatlah|buat|bikin|saya\s+mau|aku\s+mau|please|make|create)\s+/i;
const PROMPT_NOISE = /\b(?:motion\s*graphics?|animasi\s+kartun|animasi|kartun|cartoons?|voice\s*over|voiceover|narasi|tts|tanpa\s+footage|footage|b-?roll|klip|clip|caption|subtitle|overlay|hook|9:16|vertikal)\b/gi;
/** Media/production framing around the actual message ("video singkat tentang …", "short explainer about …"). */
const BRIEF_MEDIA = /\b(?:video|explainer|reels?|shorts?|slideshow|singkat|pendek|short|explain(?:ing|s)?|describe|tentang|mengenai|about)\b/gi;
// Each item ends at its own sentence end, otherwise one greedy match swallows every later point.
const LIST_ITEM_PATTERN = /(?:^|[\n,;:]|\.\s|\s(?:dan|and|serta)\s)\s*(?:\d{1,2}[.)]|[-•*·])\s+([^\n,;.!?]+)/gi;
const CTA_PREFIX = /\b(?:cta|call\s*to\s*action|ajakan|penutup)\b\s*[:\-–]?\s*/i;
const CTA_VERB = /\b(?:ikuti|follow|subscribe|klik|click|download|unduh|kunjungi|visit|simpan|save|daftar|sign\s*up|beli|order|pesan|bagikan|share)\b/i;

/** Plain lowercase letters/numbers so two phrasings of the same point compare equal. */
function plainWords(text: string): string {
  return words(text).map(plainWord).filter(Boolean).join(' ');
}

/** Content words only, so "Simpan video ini untuk nanti" and "simpan ini nanti" compare equal. */
function contentKey(text: string): string {
  return words(text).map(plainWord).filter((word) => word && !FILLER_WORDS.has(word)).join(' ');
}

/**
 * Clean one prompt phrase into something speakable: drop production instructions, timings and
 * trailing meta notes ("2 poin utama", "CTA di akhir") without touching the actual content.
 */
function cleanPoint(value: string): string {
  const text = value
    .replace(LEAD_IN, '')
    // A labelled field ("Topik: …", "Tema: …") names the subject, it is not a talking point.
    .replace(/^\s*(?:topik|tema|judul|topic|subject)\s*[:：]\s*/i, '')
    // List markers ("1.", "2)", "- ") are formatting, not spoken words, even inline.
    .replace(/(^|[.!?\s])\d{1,2}[.)]\s+/g, '$1')
    .replace(/^\s*[-•*·]\s+/, '')
    .replace(PROMPT_NOISE, ' ')
    .replace(BRIEF_MEDIA, ' ')
    .replace(STORY_FRAMING, ' ')
    .replace(/\b(?:durasi\s*)?\d+(?:[.,]\d+)?\s*(?:detik|menit|seconds?|secs?|minutes?|mins?)\b/gi, ' ')
    .replace(/\b(?:di\s+awal|di\s+akhir|di\s+bagian\s+akhir)\b/gi, ' ')
    .replace(/\b(?:cta|call\s*to\s*action)\b\s*[:\-–]?/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .trim();
  return trimFillers(text).replace(/^[,;:\-–\s]+|[,;:\-–\s]+$/g, '');
}

/** A one-line brief separates its points with spaces ("… awal 2) …"): give each marker its own line. */
function listSeparated(brief: string): string {
  return brief.replace(/[ \t]+(?=\d{1,2}[.)][ \t])/g, '\n');
}

/** Numbered/bulleted points the user listed in the brief ("1. …", "2) …", "- …"). */
function briefListItems(brief: string): string[] {
  const items: string[] = [];
  LIST_ITEM_PATTERN.lastIndex = 0;
  const source = listSeparated(brief);
  let match: RegExpExecArray | null;
  while ((match = LIST_ITEM_PATTERN.exec(source))) {
    const value = match[1].trim();
    if (value) items.push(value);
  }
  return items;
}

function withoutListItems(brief: string): string {
  LIST_ITEM_PATTERN.lastIndex = 0;
  return listSeparated(brief).replace(LIST_ITEM_PATTERN, ' ');
}

const TOPIC_FIELD = /^[ \t]*(?:topik|tema|judul|topic|subject)[ \t]*[:：][ \t]*(.+)$/im;
const LABELLED_LINE = /^[ \t]*(?:topik|tema|judul|topic|subject|cta|call\s*to\s*action|ajakan|penutup)[ \t]*[:：].*$/gim;

/** Labelled brief fields ("Topik: …", "CTA: …") are read on their own, never as talking points. */
function withoutLabelledLines(brief: string): string {
  return brief.replace(LABELLED_LINE, ' ');
}

/** Topic of the narration: the labelled/quoted subject when the prompt names one, else the first clause. */
function briefTopic(brief: string, language: VoiceOverLanguage, projectName: string): string {
  const field = TOPIC_FIELD.exec(brief);
  if (field) {
    const value = cleanPoint(field[1]);
    if (meaningfulWords(value) >= 1) return shorten(value, 10);
  }
  const quoted = /["“'‘]([^"”'’\n]{3,80})["”'’]/.exec(brief);
  if (quoted) {
    const value = cleanPoint(quoted[1]);
    if (meaningfulWords(value) >= 1) return shorten(value, 10);
  }
  const source = narrationSource(withoutListItems(withoutLabelledLines(brief)));
  const clause = splitClauses(source)[0];
  const value = clause || cleanPoint(projectName) || (language === 'en' ? 'this idea' : 'ide ini');
  return shorten(value, 10);
}

/**
 * Talking points taken from the prompt itself: explicit list items first, then the remaining
 * clauses. This is what keeps the generated narration about the user's actual topic instead of a
 * generic template.
 */
function briefPoints(brief: string, topic: string, cta: string | null): string[] {
  const topicKey = plainWords(topic);
  const ctaKey = cta ? contentKey(cta) : '';
  // The CTA is spoken once, as the closing line: remove it from the brief first, otherwise a list
  // item that ends with "… CTA: Simpan video ini" swallows it into the last point.
  const source = cta ? brief.replace(cta, ' ') : brief;
  const candidates = [
    ...briefListItems(source).map((item) => cleanPoint(item)),
    // The first free clause is the topic only when no labelled topic exists.
    ...splitClauses(narrationSource(withoutListItems(withoutLabelledLines(source))))
      .slice(TOPIC_FIELD.test(source) ? 0 : 1)
      .map((clause) => cleanPoint(clause)),
  ];
  const points: string[] = [];
  for (const candidate of candidates) {
    if (!candidate || meaningfulWords(candidate) < 1) continue;
    if (plainWords(candidate) === topicKey) continue;
    // The CTA is spoken once, as the closing line: never repeat it as a numbered point.
    const candidateKey = contentKey(candidate);
    if (ctaKey && (candidateKey === ctaKey || candidateKey.startsWith(`${ctaKey} `))) continue;
    if (points.some((point) => plainWords(point) === plainWords(candidate))) continue;
    points.push(shorten(candidate, 18));
    if (points.length >= 3) break;
  }
  return points;
}

/** "CTA di akhir" / "CTA at the end" only says where the card goes; it is not a spoken line. */
const CTA_PLACEMENT = /^(?:(?:di|pada|ke|at|in|on|near|towards?)\s+)?(?:bagian\s+)?(?:akhir|awal|penutup|end|start|beginning|closing|last|ending)\b/i;

/** Explicit call to action from the prompt ("CTA: …", "Follow sekarang"), when it really has one. */
export function briefCta(brief: string): string | null {
  // Every labelled CTA is checked: "CTA di akhir" is a placement note, the next "CTA: Simpan …" is the line.
  const pattern = new RegExp(CTA_PREFIX.source, 'gi');
  let labelled: RegExpExecArray | null;
  while ((labelled = pattern.exec(brief))) {
    const tail = brief.slice(labelled.index + labelled[0].length).split(/[\n]|(?<=[.!?])\s+/)[0];
    // "Simpan video ini" loses "video" to the noise filter: a labelled CTA is the user's own line.
    const raw = tail.replace(/^[\s"“'‘]+|[\s"”'’.!?]+$/g, '').replace(/\s+/g, ' ');
    if (words(raw).length >= 2 && words(raw).length <= 20 && !CTA_PLACEMENT.test(raw)) return raw;
    const value = cleanPoint(tail);
    if (meaningfulWords(value) >= 2) return value;
  }
  const clause = splitClauses(narrationSource(brief)).find((candidate) => CTA_VERB.test(candidate));
  if (!clause) return null;
  const value = cleanPoint(clause);
  return meaningfulWords(value) >= 2 ? value : null;
}

/**
 * One speakable sentence from a prompt phrase. Ellipses are removed (TTS reads them as an odd
 * trailing pause) and over-long points are cut on a word boundary, never mid-word.
 */
function spokenSentence(value: string, maxWords = 26): string {
  const cleaned = cleanPoint(value).replace(/…+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const parts = words(cleaned);
  const clipped = parts.length > maxWords ? parts.slice(0, maxWords) : parts;
  return endSentence(capitalize(clipped.join(' ').replace(/[.,;:]+$/, '')));
}

/** "Pertama, …" / "First, …" so a structured read is clear without a filler sentence. */
function withOrdinal(sentence: string, ordinal: string): string {
  const body = sentence.replace(/[.!?]+$/, '');
  return endSentence(`${ordinal}, ${body.charAt(0).toLowerCase()}${body.slice(1)}`);
}

/**
 * Framing lines for a calm explainer: preview, restatement and transitions. They add spoken depth to
 * two or three short points without inventing facts, which is exactly what the reference style does
 * (question hook, one point per beat, recap, soft CTA).
 */
const NARRATION_DEPTH = {
  id: {
    preview: (count: string) => `Ada ${count} hal yang perlu kamu perhatikan.`,
    echo: [
      'Poin ini singkat, tapi penting untuk diingat.',
      'Kalau diingat dari awal, sisanya jadi lebih mudah diikuti.',
      'Coba perhatikan bagian ini pelan-pelan.',
    ],
    bridge: ['Sekarang, lanjut ke poin berikutnya.', 'Lalu, ada satu hal lagi.'],
    recapLead: 'Jadi,',
    recapJoin: 'lalu',
    recapLast: 'dan',
    // The reference's turn before the CTA ("Hal kecil seperti ini bisa berpengaruh besar").
    consequence: 'Hal kecil seperti ini bisa berpengaruh besar.',
    softClose: 'Semoga membantu, ya.',
    // A brief with no points still needs a read: these lines frame the topic without adding a claim.
    topic: [
      'Kita bahas pelan-pelan, dari hal yang paling dasar.',
      'Nama ini mungkin sudah pernah kamu dengar.',
      'Yang penting, pahami dulu intinya sebelum lanjut.',
      'Tidak perlu terburu-buru, simak satu per satu.',
      'Kalau dasarnya sudah jelas, sisanya lebih mudah diikuti.',
      'Coba ingat lagi saat kamu membutuhkannya nanti.',
    ],
  },
  en: {
    preview: (count: string) => `There are ${count} things worth knowing.`,
    echo: [
      'It is a short point, but an important one.',
      'Remember it early and the rest is easier to follow.',
      'Take a moment with this one.',
    ],
    bridge: ['Now, on to the next point.', 'Then, there is one more thing.'],
    recapLead: 'So,',
    recapJoin: 'then',
    recapLast: 'and',
    consequence: 'Small details like this can make a big difference.',
    softClose: 'Hope this helps.',
    topic: [
      "Let's take it slowly, starting from the basics.",
      'You may have heard this name before.',
      'What matters is understanding the idea before moving on.',
      'No need to rush, take it one step at a time.',
      'Once the basics are clear, the rest is easier to follow.',
      'Keep it in mind for the next time you need it.',
    ],
  },
} as const;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Every fixed framing sentence, matched without its final punctuation. */
const FIXED_DEPTH_LINES = [NARRATION_DEPTH.id, NARRATION_DEPTH.en].flatMap((depth) => [
  ...depth.echo,
  ...depth.bridge,
  ...depth.topic,
  depth.consequence,
  depth.softClose,
]);

/** Recap/preview/framing lines are structure, not content: overlays must not use them as main points. */
const DEPTH_LINE = new RegExp(
  [
    'ada\\s+(?:satu|dua|tiga|empat)\\s+hal',
    'there\\s+(?:are|is)\\s+\\w+\\s+things',
    '^ini\\s+yang\\s+perlu\\s+kamu\\s+tahu\\s+soal',
    '^langsung\\s+ke\\s+poinnya',
    '^kita\\s+bahas\\s+.+\\s+secara\\s+ringkas',
    '^here\\s+is\\s+what\\s+you\\s+need\\s+to\\s+know',
    '^straight\\s+to\\s+the\\s+point',
    "^let's\\s+go\\s+over\\s+.+\\s+briefly",
    '^jadi,',
    '^so,',
    '^sekarang,',
    '^now,',
    ...FIXED_DEPTH_LINES.map((line) => `^${escapeRegExp(line.replace(/[.!?]+$/, '')).replace(/\s+/g, '\\s+')}`),
  ].join('|'),
  'i',
);

export function isNarrationDepthLine(sentence: string): boolean {
  return DEPTH_LINE.test(sentence.trim());
}

function countWord(count: number, language: VoiceOverLanguage): string {
  const id = ['satu', 'dua', 'tiga', 'empat'];
  const en = ['one', 'two', 'three', 'four'];
  return (language === 'id' ? id : en)[Math.max(0, Math.min(3, count - 1))];
}

/**
 * Deterministic "AI auto-director" narration written from the prompt itself.
 *
 * An explicit user script always wins and is used verbatim. Otherwise the script is the user's own
 * topic plus their own points/CTA: one short framing sentence, then the actual content. No fictional
 * story framing, no filler lines between points and no invented call to action — those are what made
 * the voice over sound like a made-up concept instead of the brief.
 *
 * Opsi 1 reads as a structured explanation (ordered points), Opsi 2 as a direct, punchy read.
 */
export function planVoiceOverScript(
  brief: string,
  settings: VoiceOverSettings,
  variant: VoiceOverVariant,
  durationSec: number,
  projectName = '',
): string {
  // An explicit user script is used verbatim; the hard cap is a safety net for the TTS payload.
  const manual = settings.script.trim();
  if (manual) return manual.slice(0, MAX_VOICE_SCRIPT_CHARS);

  // Soft budget: the scene grows to the real narration length, so the user's points are never cut
  // just to hit the target duration. Only a genuinely long read is trimmed.
  const calm = settings.pace === 'calm';
  // A calm read needs fewer words per second (and shorter clauses) so the pauses stay audible. The
  // budget is the target, not a ceiling: a two-line brief must still fill a 38s explainer.
  // Calm rates are measured, not guessed: edge-tts id-ID at -6% reads ~1.5 words/s once sentence
  // pauses are included (72 words -> 48s), English ~2.1. `generateOptions` re-plans once against the
  // real audio length if a provider still lands far from the target.
  const calmWordsPerSecond = settings.language === 'id' ? CALM_WORDS_PER_SECOND.id : CALM_WORDS_PER_SECOND.en;
  const budgetWords = Math.max(14, Math.min(500, Math.round(durationSec * (calm ? calmWordsPerSecond : WORDS_PER_SECOND * 1.5))));
  const id = settings.language === 'id';
  const topic = briefTopic(brief, settings.language, projectName);
  const cta = briefCta(brief);
  const points = briefPoints(brief, topic, cta);
  const formal = settings.style === 'formal';

  // No list points and no CTA means the brief is one statement: speak that statement itself instead
  // of framing the topic and then repeating it in a second sentence.
  const statement = points.length ? '' : spokenSentence(cleanPoint(withoutListItems(brief)), calm ? 20 : 30);
  const lead = !points.length && !cta && statement
    ? statement
    : variant === 'opsi-2'
      ? (id ? `Langsung ke poinnya: ${topic}.` : `Straight to the point: ${topic}.`)
      : formal
        ? (id ? `Kita bahas ${topic} secara ringkas.` : `Let's go over ${topic} briefly.`)
        : (id ? `Ini yang perlu kamu tahu soal ${topic}.` : `Here is what you need to know about ${topic}.`);

  const ordinals = id ? ['Pertama', 'Kedua', 'Ketiga', 'Keempat'] : ['First', 'Second', 'Third', 'Fourth'];
  const body = points
    .map((point, index) => {
      const sentence = spokenSentence(point, calm ? 14 : 26);
      if (!sentence) return '';
      // A structured read (opsi 1) benefits from ordering; opsi 2 stays short and direct.
      return variant === 'opsi-1' && points.length > 1
        ? withOrdinal(sentence, ordinals[index] || ordinals[ordinals.length - 1])
        : sentence;
    })
    .filter(Boolean);

  // The prompt's own CTA is spoken verbatim; no generic "follow now" is ever appended.
  // A labelled CTA the noise filter would gut ("Simpan video ini" -> "Simpan") is spoken as written.
  // A short CTA is the user's own line, spoken verbatim: the noise filter would drop words like
  // "video" ("Simpan video ini untuk nanti" must not become "Simpan ini untuk nanti").
  const closing = cta
    ? (words(cta).length <= 12 ? endSentence(capitalize(cta)) : spokenSentence(cta, calm ? 16 : 22))
    : '';

  // Fill the spoken budget with structure around the points (hook question, preview, one
  // restatement per point, transitions, a recap and a consequence line) so a calm explainer reaches
  // its target length instead of ending after two short lines. Only framing is added: the user's own
  // points and CTA are never rewritten, and they are always kept — framing only uses the words left.
  const depth = id ? NARRATION_DEPTH.id : NARRATION_DEPTH.en;
  const lower = (value: string) => `${value.charAt(0).toLowerCase()}${value.slice(1)}`;
  const hookQuestion = points.length && topic ? `${capitalize(topic).replace(/[.,;:!?]+$/, '')}?` : '';
  const preview = points.length >= 2 ? depth.preview(countWord(points.length, settings.language)) : '';
  const recapPoints = points.length >= 2
    ? points
        .map((point) => spokenSentence(point, calm ? 10 : 20).replace(/[.!?]+$/, ''))
        .filter(Boolean)
    : [];
  const recap = recapPoints.length
    ? endSentence(`${depth.recapLead} ${recapPoints
        .map((point, index) => (index === 0 ? lower(point) : `${index === recapPoints.length - 1 && index > 1 ? depth.recapLast : depth.recapJoin} ${lower(point)}`))
        .join(', ')}`)
    : '';

  type Line = { text: string; priority: number };
  // Reading order; `priority` decides which framing survives a tight budget (0 = always kept).
  const lines: Line[] = [];
  const push = (text: string, priority: number) => {
    if (text) lines.push({ text, priority });
  };
  // The question hook is the calm style's opening (reference: "Butter suhu ruang?").
  if (calm) push(hookQuestion, 2);
  push(lead, 0);
  push(preview, 1);
  if (!body.length) depth.topic.forEach((line, index) => push(line, 3 + index));
  body.forEach((sentence, index) => {
    push(sentence, 0);
    push(depth.echo[index % depth.echo.length], 3 + index);
    if (index < body.length - 1) push(depth.bridge[index % depth.bridge.length], 6 + index);
  });
  push(recap, 2);
  if (calm) push(depth.consequence, 9);
  if (closing) push(closing, 0);
  else if (calm) push(depth.softClose, 10);

  const keep = new Set<Line>(lines.filter((line) => line.priority === 0));
  let used = [...keep].reduce((sum, line) => sum + words(line.text).length, 0);
  // Framing is added by priority while it fits; a calm read may run ~8% over so the tail is not silent.
  const ceiling = Math.round(budgetWords * (calm ? 1.08 : 1));
  for (const line of [...lines].filter((item) => item.priority > 0).sort((x, y) => x.priority - y.priority)) {
    const count = words(line.text).length;
    if (used >= budgetWords) break;
    if (used + count > ceiling) continue;
    keep.add(line);
    used += count;
  }
  return lines.filter((line) => keep.has(line)).map((line) => line.text).join(' ');
}

/** A closing call to action is not a "poin" beat, so it is kept off the point markers. */
const CTA_START = /^\s*(?:simpan|save|ikuti|follow|subscribe|klik|click|download|unduh|kunjungi|visit|daftar|sign\s*up|beli|order|pesan|bagikan|share|like|komen|comment)\b/i;

/**
 * Short on-screen beats taken from the narration, used for motion graphics/cartoon speech.
 *
 * The first sentence is only the framing line ("Ini yang perlu kamu tahu soal X"), which reads
 * badly as a headline, so the content sentences are preferred when the script has any.
 */
export function scriptBeats(script: string, brief = ''): VoiceOverBeats {
  const ctaLine = brief ? briefCta(brief) : null;
  const ctaKey = ctaLine ? contentKey(ctaLine) : '';
  const isCta = (sentence: string) => Boolean(ctaKey) && contentKey(sentence).startsWith(ctaKey.split(' ').slice(0, 3).join(' '));
  const question = script.split(/(?<=[.!?])\s+/)[0]?.trim() || '';
  const stripOrdinal = /^(?:pertama|kedua|ketiga|keempat|first|second|third|fourth)\b[,;:]?\s*/i;
  // Filter at sentence level before splitting: a depth line is one whole sentence, and splitting it
  // on its commas leaves a fragment ("tapi penting untuk diingat") that would read like a main point.
  const sentences = script
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !/^\s*(?:jadi,|so,)/i.test(sentence))
    .filter((sentence) => !isNarrationDepthLine(sentence))
    .filter((sentence) => !CTA_START.test(sentence))
    .filter((sentence) => !isCta(sentence))
    .flatMap((sentence) => splitClauses(sentence))
    .map((sentence) => sentence.replace(/[.!?]+$/, '').replace(stripOrdinal, '').trim())
    .filter(Boolean);
  const content = sentences.slice(1);
  const beat = (index: number, maxWords: number, fallback: string) =>
    shorten(content[index] || sentences[index] || sentences[0] || script, maxWords) || fallback;
  const hook = beat(0, 7, 'MULAI DI SINI');
  const callout = beat(1, 5, hook);
  const emphasis = beat(2, 6, hook);
  // Short numbered labels (max 3) so an overlay can show "1 … 2 … 3" on the beat.
  const points = content
    .slice(0, 3)
    .map((sentence) => shorten(sentence, 5).replace(/…$/, '').trim())
    .filter(Boolean);
  const title = /\?$/.test(question) && words(question).length <= 8 ? question : undefined;
  return { hook, callout, emphasis, points, ...(title ? { title } : {}), ...(ctaLine ? { cta: ctaLine } : {}) };
}

type TimedWord = { word: string; start: number; end: number };

/**
 * Caption timing derived from the narration script. Word boundaries are approximated from word
 * length plus punctuation pauses, which keeps captions aligned with the voice over without needing
 * a second speech-to-text pass.
 */
export function captionClipsForScript(
  script: string,
  durationSec: number,
  fps: number,
  style: CaptionStyle,
  wordsPerCaption = 4,
): CaptionClip[] {
  const tokens = words(script);
  if (!tokens.length || durationSec <= 0) return [];
  const safeFps = fps > 0 ? fps : 30;
  const totalFrames = Math.max(1, Math.round(durationSec * safeFps));

  const weights = tokens.map((word) => {
    const letters = word.replace(/[^\p{L}\p{N}]/gu, '').length;
    const pause = /[.!?]$/.test(word) ? 3 : /[,;:]$/.test(word) ? 1.4 : 0;
    return Math.max(2, letters + 1.6 + pause);
  });
  const weightSum = weights.reduce((total, weight) => total + weight, 0);
  const lead = Math.min(0.18, durationSec * 0.05);
  const usable = Math.max(0.2, durationSec - lead - Math.min(0.2, durationSec * 0.05));

  let cursor = lead;
  const timed: TimedWord[] = tokens.map((word, index) => {
    const start = cursor;
    cursor += (weights[index] / weightSum) * usable;
    return { word, start, end: cursor };
  });

  const groups: TimedWord[][] = [];
  let current: TimedWord[] = [];
  for (const word of timed) {
    const previous = current[current.length - 1];
    if (current.length >= Math.max(1, wordsPerCaption) || (previous && word.start - previous.end > 0.45)) {
      if (current.length) groups.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length) groups.push(current);

  return groups.map((group) => {
    const startFrame = Math.min(totalFrames - 1, Math.max(0, Math.round(group[0].start * safeFps)));
    const endFrame = Math.min(totalFrames, Math.max(startFrame + 1, Math.round(group[group.length - 1].end * safeFps)));
    return {
      id: randomUUID(),
      text: group.map((item) => item.word).join(' ').trim(),
      startFrame,
      durationInFrames: Math.max(1, endFrame - startFrame),
      style,
    };
  }).filter((clip) => Boolean(clip.text));
}

function estimateSeconds(script: string): number {
  return Math.max(1.2, words(script).length / WORDS_PER_SECOND + 0.4);
}

/* ------------------------------------------------------------------ */
/* TTS providers                                                       */
/* ------------------------------------------------------------------ */

type AudioResult = {
  buffer: Buffer;
  ext: string;
  /** Measured length of the rendered audio, used when the container header cannot be parsed. */
  durationSec?: number;
  /** Non-fatal note (e.g. mp3 transcoding unavailable) surfaced on the generated option. */
  warning?: string;
};

/** Default Gemini TTS model (Google AI Studio). Override with `GEMINI_TTS_MODEL`. */
export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';
/** Multilingual Gemini prebuilt voices: warm narrator vs. high-energy read. */
const GEMINI_VOICES = { warm: 'Kore', energetic: 'Puck' } as const;

/**
 * Common install locations for the `edge-tts` CLI when it is not on PATH: `pip install --user`
 * puts it in `~/.local/bin`, pipx and project virtualenvs keep their own `bin/`.
 */
function edgeTtsFallbackPaths(): string[] {
  const homes = [...new Set([process.env.HOME, os.homedir()].filter((home): home is string => Boolean(home?.trim())))];
  const paths = homes.flatMap((home) => [
    path.join(home, '.local', 'bin', 'edge-tts'),
    path.join(home, '.local', 'share', 'pipx', 'venvs', 'edge-tts', 'bin', 'edge-tts'),
  ]);
  for (const venv of ['.venv', 'venv', '.venv-tts']) {
    paths.push(path.join(process.cwd(), venv, 'bin', 'edge-tts'));
  }
  paths.push('/opt/edge-tts/bin/edge-tts', '/usr/local/bin/edge-tts', '/usr/bin/edge-tts');
  return paths;
}

/**
 * Resolve the CLI once and reuse it for the whole process.
 *
 * Order: `EDGE_TTS_BIN` (absolute path or name) → `PATH` → common install locations above. A stale
 * `EDGE_TTS_BIN` falls through instead of hiding a working `edge-tts`, so a bad override cannot
 * silently downgrade every generation to the placeholder audio.
 */
async function resolveEdgeTtsBin(): Promise<string | null> {
  if (!edgeBinPromise) {
    edgeBinPromise = (async () => {
      const searchPath = await executableSearchPath();
      const fallbackPaths = edgeTtsFallbackPaths();
      if (process.env.EDGE_TTS_BIN?.trim()) {
        try {
          return await resolveExecutable('edge-tts', process.env.EDGE_TTS_BIN, { searchPath, fallbackPaths });
        } catch {
          // Stale override: keep looking in PATH and the fallback locations below.
        }
      }
      try {
        return await resolveExecutable('edge-tts', undefined, { searchPath, fallbackPaths });
      } catch {
        return null;
      }
    })();
  }
  return edgeBinPromise;
}

let edgeBinPromise: Promise<string | null> | null = null;

async function hasEdgeTts(): Promise<boolean> {
  return (await resolveEdgeTtsBin()) !== null;
}

/**
 * Provider order.
 *
 * `VO_PROVIDER=gemini|edge` pins the voice-over provider; `auto` (default) prefers Google AI Studio
 * Gemini TTS when `GEMINI_API_KEY` is set, then the legacy `TTS_PROVIDER` chain. `synthesizeVoiceOver`
 * falls back from Gemini to Edge automatically, so a missing key or a 429 never stops a generation.
 */
async function resolveProvider(): Promise<{ provider: VoiceOverProvider; warning?: string }> {
  const vo = (process.env.VO_PROVIDER || 'auto').trim().toLowerCase();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const warnings: string[] = [];

  if (vo === 'gemini') {
    if (geminiKey) return { provider: 'gemini' };
    warnings.push('VO_PROVIDER=gemini tetapi GEMINI_API_KEY belum diset; memakai edge-tts.');
    return (await hasEdgeTts())
      ? { provider: 'edge', warning: warnings.join(' ') }
      : {
          provider: 'placeholder',
          warning: `${warnings.join(' ')} edge-tts juga tidak ditemukan; Voice Over memakai audio placeholder.`,
        };
  }
  if (vo === 'edge') {
    if (await hasEdgeTts()) return { provider: 'edge' };
    return { provider: 'placeholder', warning: 'VO_PROVIDER=edge tetapi edge-tts tidak ditemukan; Voice Over memakai audio placeholder.' };
  }
  if (vo && vo !== 'auto') {
    warnings.push(`VO_PROVIDER="${vo}" tidak dikenal (pakai auto|gemini|edge); melanjutkan deteksi otomatis.`);
  }

  const explicit = (process.env.TTS_PROVIDER || '').trim().toLowerCase();
  const explicitWarning = warnings.length ? warnings.join(' ') : undefined;
  if (explicit && explicit !== 'auto') {
    if (explicit === 'edge' || explicit === 'openai' || explicit === 'elevenlabs' || explicit === 'local') {
      return { provider: explicit, ...(explicitWarning ? { warning: explicitWarning } : {}) };
    }
    return {
      provider: 'placeholder',
      warning: `TTS_PROVIDER="${explicit}" tidak dikenal; memakai audio placeholder.`,
    };
  }
  if (geminiKey) return { provider: 'gemini', ...(explicitWarning ? { warning: explicitWarning } : {}) };
  if (process.env.ELEVENLABS_API_KEY) return { provider: 'elevenlabs', ...(explicitWarning ? { warning: explicitWarning } : {}) };
  if (process.env.OPENAI_API_KEY) return { provider: 'openai', ...(explicitWarning ? { warning: explicitWarning } : {}) };
  if (process.env.TTS_API_URL) return { provider: 'local', ...(explicitWarning ? { warning: explicitWarning } : {}) };
  if (await hasEdgeTts()) return { provider: 'edge', ...(explicitWarning ? { warning: explicitWarning } : {}) };
  return {
    provider: 'placeholder',
    warning: `${warnings.join(' ')} Provider TTS belum dikonfigurasi (set GEMINI_API_KEY, OPENAI_API_KEY, ELEVENLABS_API_KEY, TTS_API_URL, atau install edge-tts); Voice Over memakai audio placeholder.`.trim(),
  };
}

/** Edge neural voices: a calm narrator for Opsi 1, a higher-energy voice for Opsi 2/energik. */
const EDGE_VOICES: Record<VoiceOverLanguage, { warm: string; energetic: string }> = {
  id: { warm: 'id-ID-GadisNeural', energetic: 'id-ID-ArdiNeural' },
  en: { warm: 'en-US-AriaNeural', energetic: 'en-US-GuyNeural' },
};

/**
 * A locale-carrying voice name (`id-ID-GadisNeural`, `en-US-AriaNeural`) must match the script
 * language; language-agnostic names (`Kore`, `Puck`, `nova`, `onyx`) always pass.
 */
function voiceFitsLanguage(voice: string, language: VoiceOverLanguage): boolean {
  const match = /^([a-z]{2,3})(?:-[a-z0-9]{2,8})?[-_]/i.exec(voice);
  return !match || match[1].toLowerCase() === language;
}

/** The provider's built-in voice for this language/style, ignoring every env override. */
function defaultVoice(provider: VoiceOverProvider, settings: VoiceOverSettings, variant: VoiceOverVariant): string {
  const energetic = settings.style === 'energik' || variant === 'opsi-2';
  if (provider === 'edge') return EDGE_VOICES[settings.language][energetic ? 'energetic' : 'warm'];
  if (provider === 'gemini') return energetic ? GEMINI_VOICES.energetic : GEMINI_VOICES.warm;
  if (provider === 'openai') return energetic ? 'onyx' : 'nova';
  if (provider === 'elevenlabs') return '21m00Tcm4TlvDq8ikWAM';
  return settings.style;
}

/**
 * Edge voice order: `EDGE_TTS_VOICE_ID` / `EDGE_TTS_VOICE_EN` (per language) → `EDGE_TTS_VOICE` →
 * `TTS_VOICE` (shared with other providers) → style default. Any valid Edge voice can be forced,
 * e.g. `EDGE_TTS_VOICE_EN=en-US-AnaNeural` for a brighter read. An override whose locale does not
 * match the narration language (an `en-US` voice for an Indonesian script) is skipped.
 */
function edgeVoice(settings: VoiceOverSettings, variant: VoiceOverVariant): string {
  const perLanguage = (settings.language === 'en' ? process.env.EDGE_TTS_VOICE_EN : process.env.EDGE_TTS_VOICE_ID)?.trim();
  const shared = process.env.EDGE_TTS_VOICE?.trim() || process.env.TTS_VOICE?.trim();
  const configured = [perLanguage, shared].find((voice) => voice && voiceFitsLanguage(voice, settings.language));
  if (configured) return configured;
  return defaultVoice('edge', settings, variant);
}

function voiceFor(provider: VoiceOverProvider, settings: VoiceOverSettings, variant: VoiceOverVariant): string {
  const override = process.env.TTS_VOICE?.trim();
  const usable = override && voiceFitsLanguage(override, settings.language) ? override : undefined;
  if (provider === 'edge') return edgeVoice(settings, variant);
  if (provider === 'gemini') {
    const configured = process.env.GEMINI_TTS_VOICE?.trim();
    if (configured && voiceFitsLanguage(configured, settings.language)) return configured;
    return usable || defaultVoice(provider, settings, variant);
  }
  if (provider === 'openai') return process.env.OPENAI_TTS_VOICE?.trim() || defaultVoice(provider, settings, variant);
  if (provider === 'elevenlabs') return process.env.ELEVENLABS_VOICE_ID?.trim() || defaultVoice(provider, settings, variant);
  if (provider === 'local') return usable || settings.style;
  return settings.style;
}

/**
 * Language lock for the spoken audio: an Indonesian script is never read by an `en-US` voice, even
 * when `TTS_VOICE` / `EDGE_TTS_VOICE` was configured for English videos.
 */
function voicedFor(
  provider: VoiceOverProvider,
  settings: VoiceOverSettings,
  variant: VoiceOverVariant,
  warnings: string[],
): string {
  const voice = voiceFor(provider, settings, variant);
  if (voiceFitsLanguage(voice, settings.language)) return voice;
  const fallback = defaultVoice(provider, settings, variant);
  warnings.push(`Voice ${voice} tidak cocok dengan naskah ${settings.language.toUpperCase()}; memakai ${fallback}.`);
  return fallback;
}

function rateFor(settings: VoiceOverSettings, variant: VoiceOverVariant): number {
  // A calm read wins over the per-option energy bias: the preset asked for a slower, softer read.
  if (settings.pace === 'calm') return 0.94;
  if (settings.style === 'energik' || variant === 'opsi-2') return 1.12;
  if (settings.style === 'formal') return 0.96;
  return 1;
}

function extensionForContentType(contentType: string): string {
  const type = contentType.toLowerCase();
  if (type.includes('wav') || type.includes('wave')) return 'wav';
  if (type.includes('ogg') || type.includes('opus')) return 'ogg';
  if (type.includes('mpeg') || type.includes('mp3')) return 'mp3';
  if (type.includes('mp4') || type.includes('m4a') || type.includes('aac')) return 'm4a';
  return 'mp3';
}

function runProcess(bin: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`edge-tts timeout setelah ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish(code === 0 ? undefined : new Error(stderr.trim() || `edge-tts exited with code ${code}`));
    });
  });
}

async function edgeTts(text: string, voice: string, rate: number): Promise<AudioResult> {
  const bin = await resolveEdgeTtsBin();
  if (!bin) throw new Error('edge-tts tidak ditemukan; set EDGE_TTS_BIN ke path binary edge-tts');
  const temporary = path.join(os.tmpdir(), `voiceover-${randomUUID()}.mp3`);
  const percent = Math.round(Math.abs(rate - 1) * 100);
  const rateFlag = `--rate=${rate >= 1 ? '+' : '-'}${percent}%`;
  try {
    // The public Edge endpoint sometimes drops a single request on a long read (no audio, 403):
    // retry once before the caller degrades to the placeholder.
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await runProcess(bin, ['--voice', voice, '--text', text, '--write-media', temporary, rateFlag], 90_000);
        const buffer = await fs.readFile(temporary);
        if (buffer.length < 100) throw new Error('edge-tts menghasilkan file audio kosong');
        return { buffer, ext: 'mp3' };
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        await fs.rm(temporary, { force: true }).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw lastError ?? new Error('edge-tts gagal');
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

/** Run a binary and capture stdout; used for the Gemini → mp3 transcode. */
function runProcessCapture(bin: string, args: string[], timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error, output?: Buffer) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(output ?? Buffer.alloc(0));
    };
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`${path.basename(bin)} timeout setelah ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const failure = code === 0 ? undefined : new Error(stderr.trim() || `${path.basename(bin)} exited with code ${code}`);
      finish(failure, Buffer.concat(chunks));
    });
  });
}

/** Wrap raw PCM (L16/L24) from a Gemini audio response in a playable WAV container. */
function pcmToWav(pcm: Buffer, sampleRate: number, channels = 1, bitsPerSample = 16): Buffer {
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(Math.round(sampleRate * blockAlign), 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Gemini returns `audio/L16;codec=pcm;rate=24000` (raw PCM) or a complete WAV; normalise to WAV. */
function geminiAudioToWav(audio: Buffer, mimeType: string): Buffer {
  if (audio.length >= 12 && audio.toString('ascii', 0, 4) === 'RIFF') return audio;
  const rateMatch = /rate=(\d+)/i.exec(mimeType);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24_000;
  const bitsPerSample = /L24|24-?bit/i.test(mimeType) ? 24 : /L8|8-?bit/i.test(mimeType) ? 8 : 16;
  const channels = /channels=2|stereo/i.test(mimeType) ? 2 : 1;
  return pcmToWav(audio, sampleRate, channels, bitsPerSample);
}

/**
 * Transcode the Gemini audio to a clean mono 44.1 kHz mp3 with ffmpeg.
 *
 * `rate` is applied with `atempo`, which keeps the pitch natural while matching the pacing of the
 * Edge provider (energetic options read slightly faster, formal ones slightly slower).
 */
async function audioToMp3(input: Buffer, inputExt: string, rate: number): Promise<AudioResult> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'voiceover-gemini-'));
  const source = path.join(directory, `source.${inputExt}`);
  const target = path.join(directory, 'voiceover.mp3');
  try {
    await fs.writeFile(source, input);
    // Only ffmpeg is needed here (no ffprobe), so a probe-less install still gets a clean mp3.
    const ffmpeg = await resolveExecutable('ffmpeg', process.env.FFMPEG_BIN, {
      searchPath: await executableSearchPath(),
      fallbackPaths: ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/bin/ffmpeg', '/snap/bin/ffmpeg', '/opt/ffmpeg/bin/ffmpeg'],
    });
    const tempo = Math.abs(rate - 1) > 0.01 ? ['-filter:a', `atempo=${rate.toFixed(3)}`] : [];
    await runProcessCapture(
      ffmpeg,
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', source, ...tempo, '-codec:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '1', target],
      60_000,
    );
    const buffer = await fs.readFile(target);
    if (buffer.length < 100) throw new Error('ffmpeg menghasilkan mp3 kosong');
    return { buffer, ext: 'mp3' };
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/** Style/pace instruction wrapped around the narration (Gemini TTS has no rate parameter). */
function geminiSpeechPrompt(text: string, settings: VoiceOverSettings): string {
  const delivery = settings.style === 'energik'
    ? 'with high energy, a punchy and fast pace'
    : settings.style === 'formal'
      ? 'clearly, calmly and formally'
      : 'warmly and conversationally';
  // Multilingual voices can drift into English on their own: the language is stated before the script.
  const languageLock = settings.language === 'id'
    ? 'The script below is already written in Bahasa Indonesia. Speak it as a native Indonesian voice-over artist (id-ID pronunciation), and never translate, paraphrase or switch to English. Keep brand names and technical terms exactly as written.'
    : 'The script below is already written in English. Speak it as a native English voice-over artist and never translate or paraphrase it.';
  return `You are a voice-over artist. ${languageLock} Read the script aloud exactly as written, ${delivery}. Do not add, skip or explain anything.\n\n${text}`;
}

/**
 * Google AI Studio (Gemini API) speech generation.
 *
 * Request: `POST /v1beta/models/{model}:generateContent` with `responseModalities: ["AUDIO"]` and a
 * prebuilt `voiceConfig`. Response: base64 audio in `candidates[0].content.parts[*].inlineData`.
 * The returned PCM/WAV is transcoded to mp3 and its real length is measured for scene sync.
 */
async function geminiTts(text: string, voice: string, settings: VoiceOverSettings, rate: number): Promise<AudioResult> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error('GEMINI_API_KEY belum diset');
  const model = process.env.GEMINI_TTS_MODEL?.trim() || DEFAULT_GEMINI_TTS_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: geminiSpeechPrompt(text, settings) }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    // Collapse the API's pretty-printed JSON so the warning stays one readable line.
    throw new Error(`Gemini TTS ${response.status}: ${detail.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  const data = await response.json().catch(() => ({})) as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: unknown; mimeType?: unknown }; inline_data?: { data?: unknown; mimeType?: unknown } }> } }>;
    error?: { message?: unknown };
  };
  const parts = (data.candidates || []).flatMap((candidate) => candidate?.content?.parts || []);
  const part = parts.find((candidate) => {
    const inline = candidate.inlineData || candidate.inline_data;
    return typeof inline?.data === 'string' && Boolean(inline.data);
  });
  const inline = part?.inlineData || part?.inline_data;
  if (typeof inline?.data !== 'string' || !inline.data) {
    const reason = typeof data.error?.message === 'string' ? ` (${data.error.message.slice(0, 200)})` : '';
    throw new Error(`Gemini TTS tidak mengembalikan audio${reason}`);
  }
  const raw = Buffer.from(inline.data.replace(/^data:[^,]+,/, ''), 'base64');
  if (raw.length < 100) throw new Error('Gemini TTS mengembalikan audio kosong');
  const mimeType = typeof inline.mimeType === 'string' ? inline.mimeType : 'audio/L16;codec=pcm;rate=24000';
  const wav = geminiAudioToWav(raw, mimeType);
  // Measured before the atempo filter so a slow/fast read still reports the scene length correctly.
  const sourceSeconds = audioDurationSeconds(wav, 'wav');
  try {
    const audio = await audioToMp3(wav, 'wav', rate);
    return { ...audio, ...(sourceSeconds ? { durationSec: sourceSeconds / rate } : {}) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // A missing ffmpeg must never throw away an audio response that already works in the player.
    return {
      buffer: wav,
      ext: 'wav',
      ...(sourceSeconds ? { durationSec: sourceSeconds } : {}),
      warning: `Konversi mp3 Gemini gagal (${detail.slice(0, 160)}); memakai audio WAV.`,
    };
  }
}

async function openAiTts(text: string, voice: string, settings: VoiceOverSettings): Promise<AudioResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY belum diset');
  const languageInstruction = settings.language === 'id'
    ? 'Speak in natural Bahasa Indonesia (id-ID) with an Indonesian accent; never translate the script.'
    : 'Speak in natural English; never translate the script.';
  const instructions = settings.style === 'energik'
    ? `${languageInstruction} Speak with high energy and a fast, punchy pace.`
    : settings.style === 'formal'
      ? `${languageInstruction} Speak clearly, calmly and formally.`
      : `${languageInstruction} Speak warmly and conversationally.`;
  const model = process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts';
  const response = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      voice,
      input: text,
      response_format: 'mp3',
      // `instructions` is only accepted by the gpt-4o TTS models (tts-1/tts-1-hd reject it).
      ...(model.startsWith('gpt-4o') ? { instructions } : {}),
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`OpenAI TTS ${response.status}: ${detail.slice(0, 300)}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 100) throw new Error('OpenAI TTS mengembalikan audio kosong');
  return { buffer, ext: extensionForContentType(response.headers.get('content-type') || 'audio/mpeg') };
}

async function elevenLabsTts(text: string, voice: string): Promise<AudioResult> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error('ELEVENLABS_API_KEY belum diset');
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        text,
        model_id: process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2',
        voice_settings: { stability: 0.45, similarity_boost: 0.8 },
      }),
      signal: AbortSignal.timeout(45_000),
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`ElevenLabs TTS ${response.status}: ${detail.slice(0, 300)}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 100) throw new Error('ElevenLabs TTS mengembalikan audio kosong');
  return { buffer, ext: extensionForContentType(response.headers.get('content-type') || 'audio/mpeg') };
}

async function localTts(text: string, voice: string, settings: VoiceOverSettings): Promise<AudioResult> {
  const endpoint = process.env.TTS_API_URL;
  if (!endpoint) throw new Error('TTS_API_URL belum diset');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // BCP-47 locale so a local TTS server picks the Indonesian voice instead of an English fallback.
    body: JSON.stringify({
      text,
      voice,
      language: settings.language === 'id' ? 'id-ID' : 'en-US',
      language_code: settings.language,
      style: settings.style,
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`TTS lokal ${response.status}: ${detail.slice(0, 300)}`);
  }
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await response.json() as Record<string, unknown>;
    const base64 = [data.audio_base64, data.audioBase64, data.audio].find((value) => typeof value === 'string') as string | undefined;
    if (base64) {
      const buffer = Buffer.from(base64.replace(/^data:[^,]+,/, ''), 'base64');
      if (buffer.length < 100) throw new Error('TTS lokal mengembalikan audio kosong');
      return { buffer, ext: extensionForContentType(String(data.content_type || data.mime_type || 'audio/wav')) };
    }
    const url = [data.audio_url, data.url].find((value) => typeof value === 'string') as string | undefined;
    if (!url) throw new Error('TTS lokal tidak mengembalikan audio_base64 atau audio_url');
    const audioResponse = await fetch(url, { signal: AbortSignal.timeout(45_000) });
    if (!audioResponse.ok) throw new Error(`TTS lokal audio ${audioResponse.status}`);
    return {
      buffer: Buffer.from(await audioResponse.arrayBuffer()),
      ext: extensionForContentType(audioResponse.headers.get('content-type') || 'audio/mpeg'),
    };
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 100) throw new Error('TTS lokal mengembalikan audio kosong');
  return { buffer, ext: extensionForContentType(contentType || 'audio/mpeg') };
}

/* ------------------------------------------------------------------ */
/* Audio duration + safe placeholder                                   */
/* ------------------------------------------------------------------ */

function wavDuration(buffer: Buffer): number | null {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 20 <= buffer.length) byteRate = buffer.readUInt32LE(offset + 16);
    if (id === 'data') {
      dataSize = Math.min(size, buffer.length - (offset + 8));
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (!byteRate || !dataSize) return null;
  return dataSize / byteRate;
}

const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MP3_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000], // MPEG 2.5
};

function mp3Duration(buffer: Buffer): number | null {
  let offset = 0;
  if (buffer.length > 10 && buffer.toString('ascii', 0, 3) === 'ID3') {
    const size = ((buffer[6] & 0x7f) << 21) | ((buffer[7] & 0x7f) << 14) | ((buffer[8] & 0x7f) << 7) | (buffer[9] & 0x7f);
    offset = 10 + size;
  }
  let totalSamples = 0;
  let sampleRate = 0;
  let frames = 0;
  while (offset + 4 <= buffer.length && frames < 200_000) {
    if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }
    const versionBits = (buffer[offset + 1] >> 3) & 0x03;
    const layerBits = (buffer[offset + 1] >> 1) & 0x03;
    if (versionBits === 1 || layerBits !== 1) {
      offset += 1;
      continue;
    }
    const bitrateIndex = (buffer[offset + 2] >> 4) & 0x0f;
    const sampleRateIndex = (buffer[offset + 2] >> 2) & 0x03;
    const padding = (buffer[offset + 2] >> 1) & 0x01;
    const rates = MP3_SAMPLE_RATES[versionBits];
    if (!rates || sampleRateIndex === 3 || bitrateIndex === 0 || bitrateIndex === 15) {
      offset += 1;
      continue;
    }
    const bitrate = (versionBits === 3 ? MP3_BITRATES_V1_L3 : MP3_BITRATES_V2_L3)[bitrateIndex];
    const rate = rates[sampleRateIndex];
    const samplesPerFrame = versionBits === 3 ? 1152 : 576;
    const frameLength = Math.floor((samplesPerFrame / 8) * bitrate * 1000 / rate) + padding;
    if (frameLength < 24) {
      offset += 1;
      continue;
    }
    totalSamples += samplesPerFrame;
    sampleRate = sampleRate || rate;
    frames += 1;
    offset += frameLength;
  }
  if (!totalSamples || !sampleRate) return null;
  return totalSamples / sampleRate;
}

/** Best-effort audio length from the container header (WAV/MP3); null when unsupported. */
export function audioDurationSeconds(buffer: Buffer, ext: string): number | null {
  const normalized = ext.replace(/^\./, '').toLowerCase();
  if (normalized === 'wav') return wavDuration(buffer);
  if (normalized === 'mp3') return mp3Duration(buffer);
  return wavDuration(buffer) ?? mp3Duration(buffer);
}

function placeholderWav(durationSec: number): Buffer {
  const sampleRate = 24_000;
  const totalSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const data = Buffer.alloc(totalSamples * 2);
  for (let index = 0; index < totalSamples; index += 1) {
    const time = index / sampleRate;
    const phase = time % 0.9;
    // Soft syllable-like pulse so the placeholder is audible but clearly not speech.
    const pulse = phase < 0.28 ? Math.sin((Math.PI * phase) / 0.28) ** 2 : 0;
    const value = pulse ? Math.sin(2 * Math.PI * 196 * time) * 0.05 * pulse : 0;
    data.writeInt16LE(Math.round(value * 32767), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/* ------------------------------------------------------------------ */
/* Synthesis + timeline integration                                    */
/* ------------------------------------------------------------------ */

export async function synthesizeVoiceOver(
  projectId: string,
  variant: VoiceOverVariant,
  script: string,
  settings: VoiceOverSettings,
  budgetSeconds: number,
): Promise<VoiceOverAsset> {
  const { provider, warning: providerWarning } = await resolveProvider();
  const warnings: string[] = providerWarning ? [providerWarning] : [];
  const rate = rateFor(settings, variant);

  const synthesizeWith = async (candidate: VoiceOverProvider, candidateVoice: string): Promise<AudioResult> => {
    if (candidate === 'gemini') return geminiTts(script, candidateVoice, settings, rate);
    if (candidate === 'edge') return edgeTts(script, candidateVoice, rate);
    if (candidate === 'openai') return openAiTts(script, candidateVoice, settings);
    if (candidate === 'elevenlabs') return elevenLabsTts(script, candidateVoice);
    if (candidate === 'local') return localTts(script, candidateVoice, settings);
    throw new Error('placeholder bukan provider TTS');
  };

  // Ordered attempts: Gemini first (auto/gemini), then edge-tts, then the placeholder below. Any
  // error (missing key, rate limit, network, empty audio) moves on to the next candidate.
  const attempts: VoiceOverProvider[] = provider === 'gemini' ? ['gemini', 'edge'] : [provider];
  let audio: AudioResult | null = null;
  let usedProvider: VoiceOverProvider = provider;
  let voice = voicedFor(provider, settings, variant, warnings);

  for (const candidate of attempts) {
    if (candidate === 'placeholder') break;
    if (candidate === 'edge' && !(await hasEdgeTts())) {
      if (attempts.length > 1) warnings.push('Fallback edge-tts tidak tersedia (install edge-tts atau set EDGE_TTS_BIN).');
      continue;
    }
    const candidateVoice = voicedFor(candidate, settings, variant, warnings);
    try {
      const result = await synthesizeWith(candidate, candidateVoice);
      audio = result;
      usedProvider = candidate;
      voice = candidateVoice;
      if (result.warning) warnings.push(result.warning);
      if (candidate !== provider) {
        warnings.push(`Fallback ke ${candidate}-tts (${candidateVoice}) karena ${provider} gagal.`);
      }
      break;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      warnings.push(`TTS ${candidate} gagal (${detail.slice(0, 200)}).`);
    }
  }

  let synthetic = false;
  if (!audio) {
    usedProvider = 'placeholder';
    synthetic = true;
    const placeholderSeconds = Math.min(Math.max(1.2, budgetSeconds), Math.max(1.2, estimateSeconds(script)));
    audio = { buffer: placeholderWav(placeholderSeconds), ext: 'wav' };
    warnings.push('Voice Over memakai audio placeholder.');
  }

  // Prefer the length parsed from the real file, then the provider's own measurement.
  const parsed = audioDurationSeconds(audio.buffer, audio.ext) ?? audio.durationSec ?? null;
  const durationSec = Math.min(300, Math.max(0.5, parsed ?? estimateSeconds(script)));
  const hash = createHash('sha1')
    .update(`${script}|${voice}|${settings.style}|${settings.language}|${usedProvider}`)
    .digest('hex')
    .slice(0, 10);
  const src = `voiceover/${variant}-${usedProvider}-${hash}.${audio.ext}`;
  const absolute = projectFilePath(projectId, src);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, audio.buffer);

  return {
    src,
    provider: usedProvider,
    language: settings.language,
    style: settings.style,
    voice,
    script,
    durationSec,
    scriptSource: settings.script.trim() ? 'manual' : 'auto',
    synthetic,
    ...(warnings.length ? { warning: warnings.join(' ') } : {}),
  };
}

export function voiceOverAudioClip(asset: VoiceOverAsset, fps: number): AudioClip {
  return {
    id: randomUUID(),
    src: asset.src,
    startFrame: 0,
    durationInFrames: Math.max(1, Math.round(asset.durationSec * (fps || 30))),
    volume: 1,
    kind: 'voiceover',
  };
}

/**
 * Attach narration to an externally edited (agent) timeline: keep the audio clip, make sure the
 * composition lasts the whole narration, and add script captions when the agent left none.
 *
 * Footage-free options are also clamped to the real narration length (+ a short tail), so an agent
 * that planned a 15s scene cannot leave 5s of silent overlays after the voice over ends.
 */
export function attachVoiceOverToTimeline(timeline: Timeline, asset: VoiceOverAsset): Timeline {
  const fps = timeline.fps || 30;
  const frames = Math.max(1, Math.round(asset.durationSec * fps));
  const tailFrames = Math.max(2, Math.round(fps * 0.25));
  const sceneFrames = frames + tailFrames;
  // Video or b-roll is the only thing that defines a scene independent of the narration.
  const hasFootage = timeline.tracks.video.length > 0 || timeline.tracks.broll.length > 0;

  const clampToScene = <T extends { startFrame: number; durationInFrames: number }>(clip: T): T | null => {
    if (hasFootage) return { ...clip };
    if (clip.startFrame >= sceneFrames) return null;
    return { ...clip, durationInFrames: Math.max(1, Math.min(clip.durationInFrames, sceneFrames - clip.startFrame)) };
  };
  const clampList = <T extends { startFrame: number; durationInFrames: number }>(clips: T[]): T[] =>
    clips.flatMap((clip) => {
      const next = clampToScene(clip);
      return next ? [next] : [];
    });

  const audio = [
    ...clampList(timeline.tracks.audio.filter((clip) => clip.kind !== 'voiceover')),
    voiceOverAudioClip(asset, fps),
  ];
  const motionGraphics = clampList(timeline.tracks.motionGraphics);
  const cartoons = clampList(timeline.tracks.cartoons);
  const captions = timeline.tracks.captions.length
    ? clampList(timeline.tracks.captions)
    : captionClipsForScript(asset.script, frames / fps, fps, 'minimal', 5);
  const tracks = { ...timeline.tracks, audio, motionGraphics, cartoons, captions };

  const covered = [...motionGraphics, ...cartoons].reduce((end, clip) => Math.max(end, clip.startFrame + clip.durationInFrames), 0);
  // Footage-free scenes follow the narration exactly. With footage, only extend when the voice over
  // is longer than the edited timeline; a long video must never stretch a short overlay.
  const targetFrames = hasFootage ? frames : sceneFrames;
  const needsCoverage = hasFootage
    ? timelineDurationFrames({ tracks }) < frames
    : covered < sceneFrames;
  if (needsCoverage) {
    const anchor = [...motionGraphics, ...cartoons]
      .sort((a, b) => (b.startFrame + b.durationInFrames) - (a.startFrame + a.durationInFrames))[0];
    if (anchor) {
      anchor.durationInFrames = Math.max(anchor.durationInFrames, targetFrames - anchor.startFrame);
    } else {
      // Footage-free timelines need one layer spanning the narration, otherwise the composition
      // collapses to the audio clip and shows an empty frame.
      // Top of the frame: the bottom band belongs to captions, so burn-in bars stay clear of it.
      motionGraphics.push({
        id: randomUUID(),
        kind: 'motion-graphic',
        preset: 'progress',
        startFrame: 0,
        durationInFrames: targetFrames,
        x: 50,
        y: 8,
        scale: 0.9,
        rotation: 0,
        opacity: 1,
        easing: 'easeOut',
        speed: 1,
        text: 'VOICE OVER',
        accent: '#c4b5fd',
        align: 'center',
        direction: 'right',
        progress: 1,
      });
    }
  }

  return normalizeTimeline({ ...timeline, tracks: { ...tracks, captions } }, timeline.projectId);
}

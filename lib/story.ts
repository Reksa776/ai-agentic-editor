/**
 * Story/beat planning.
 *
 * One brief compiles into one ordered beat plan. The narration reads those beats, motion graphics
 * and cartoons are placed on those beats, and the sound FX cues use those same beat timings — so
 * voice, editing and mix cannot drift apart. The arc is chosen from the shape of the prompt
 * (numbered points, how-to, history/story, comparison, or a single idea) instead of always applying
 * the same "lead + points + recap + filler" template.
 *
 * The module is dependency-free (types only) so `lib/voiceover.ts`, `lib/overlays.ts` and
 * `lib/assets.ts` can all import it without a cycle.
 */

export type StoryLanguage = 'id' | 'en';
export type StoryVariant = 'opsi-1' | 'opsi-2';
export type StoryShape = 'listicle' | 'howto' | 'story' | 'compare' | 'single-idea';

/** `hook` opens, `context` frames the topic, `point` is one main idea, `detail` restates it,
 *  `turn` is the pivot near the end, `recap` sums up, `cta` closes. */
export type StoryBeatKind = 'hook' | 'context' | 'point' | 'detail' | 'turn' | 'recap' | 'cta';

export type StoryBeat = {
  id: string;
  kind: StoryBeatKind;
  /** Short on-screen copy (2-7 words) taken from the point itself. */
  label: string;
  /** Spoken sentence(s) for the voice over. */
  spoken: string;
  /** Lower survives a tight word budget first; 0 = content that is never dropped. */
  priority: number;
};

export type StoryPlan = {
  shape: StoryShape;
  language: StoryLanguage;
  variant: StoryVariant;
  topic: string;
  /** Short labels of the main points, in speaking order. */
  points: string[];
  title?: string;
  cta?: string;
  beats: StoryBeat[];
  script: string;
};

export type StoryBeatTiming = StoryBeat & {
  startSec: number;
  endSec: number;
  startFrame: number;
  durationInFrames: number;
};

export type StoryCueRole = 'intro' | 'accent' | 'transition' | 'punchline' | 'ambient' | 'notice';
export type StoryCue = { role: StoryCueRole; atSec: number; volume: number };

export type StoryInput = {
  brief: string;
  language: StoryLanguage;
  variant: StoryVariant;
  topic: string;
  /** Cleaned, speakable main points (already stripped of production noise). */
  points: string[];
  cta?: string | null;
  /** Budget used to decide how much framing fits around the content. */
  durationSec: number;
  /** `calm` = slow explainer read: question hook, fewer but longer beats. */
  calm?: boolean;
  projectName?: string;
};

/** Stable FNV-1a hash: one brief always gets the same (but prompt-specific) arc and wording. */
function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

const words = (text: string) => text.split(/\s+/).map((word) => word.trim()).filter(Boolean);
const countWords = (text: string) => words(text).length;

function shorten(value: string, maxWords: number): string {
  const parts = words(value.replace(/\s+/g, ' ').trim());
  return parts.length <= maxWords ? parts.join(' ') : `${parts.slice(0, maxWords).join(' ')}…`;
}

function capitalize(value: string): string {
  const trimmed = value.trim();
  return trimmed ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}` : trimmed;
}

function endSentence(value: string): string {
  const cleaned = value.replace(/[\s,;:]+$/, '').trim();
  if (!cleaned) return cleaned;
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

function lowerFirst(value: string): string {
  return `${value.charAt(0).toLowerCase()}${value.slice(1)}`;
}

/** Pick a pool entry deterministically, offset per beat so the same prompt varies internally. */
function pick<T>(items: readonly T[], seed: number, offset = 0): T {
  return items[Math.abs(seed + offset * 7919) % items.length];
}

const SHAPE_PATTERNS: Array<{ shape: StoryShape; pattern: RegExp }> = [
  { shape: 'howto', pattern: /\b(?:cara|langkah|tutorial|tips|tip|how\s+to|steps?|guide)\b/i },
  { shape: 'story', pattern: /\b(?:sejarah|asal|kisah|cerita|story|history|origin|perjalanan|journey)\b/i },
  { shape: 'compare', pattern: /\b(?:vs\.?|versus|bandingkan|perbandingan|perbedaan|bedanya|compare|difference)\b/i },
];

/**
 * The prompt's own shape decides the arc. A numbered list stays a listicle, a "cara/langkah"
 * prompt reads as a how-to, a history prompt gets a story arc with a turn, and a one-idea brief
 * gets a single-idea arc instead of being padded into a fake list.
 */
export function detectStoryShape(brief: string, pointCount: number): StoryShape {
  const matched = SHAPE_PATTERNS.find((entry) => entry.pattern.test(brief));
  if (matched && pointCount >= 1) return matched.shape;
  if (pointCount >= 2) return 'listicle';
  return 'single-idea';
}

const FRAMING = {
  id: {
    openers: [
      (topic: string) => `Ini yang paling ngaruh soal ${lowerFirst(topic)}.`,
      (topic: string) => `Soal ${lowerFirst(topic)}, ini yang sering kelewat.`,
      (topic: string) => `${capitalize(topic)}? Mulai dari sini.`,
      (topic: string) => `Sedikit soal ${lowerFirst(topic)} yang jarang diomongin.`,
      (topic: string) => `Kalau soal ${lowerFirst(topic)}, ini yang perlu kamu tahu.`,
    ],
    questions: [
      (topic: string) => `Kenapa ${lowerFirst(topic)} sering bikin bingung?`,
      (topic: string) => `${capitalize(topic).replace(/[.,;:!?]+$/, '')}: udah tepat caranya?`,
      (topic: string) => `Apa yang sebenarnya penting dari ${lowerFirst(topic)}?`,
    ],
    context: [
      'Ini yang paling ngaruh di praktiknya.',
      'Bagian ini kecil, tapi nentuin hasil.',
      'Sebelum lanjut, ini dulu.',
      'Yang sering kelewat justru di sini.',
    ],
    turns: [
      'Nah, di sini polanya mulai keliatan.',
      'Ini bagian yang paling ngaruh.',
      'Dari sini semuanya nyambung.',
      'Ini kuncinya.',
    ],
    recapLead: 'Jadi,',
    recapJoin: 'lalu',
    recapLast: 'dan',
    softClose: 'Semoga kepakai, ya.',
    ordinals: ['Pertama', 'Kedua', 'Ketiga', 'Keempat', 'Kelima', 'Keenam'],
  },
  en: {
    openers: [
      (topic: string) => `The part about ${lowerFirst(topic)} that actually matters.`,
      (topic: string) => `${capitalize(topic)} — start here.`,
      (topic: string) => `Most people get ${lowerFirst(topic)} slightly wrong.`,
      (topic: string) => `A quick take on ${lowerFirst(topic)}, no fluff.`,
      (topic: string) => `Here's the bit about ${lowerFirst(topic)} everyone skips.`,
    ],
    questions: [
      (topic: string) => `Why does ${lowerFirst(topic)} trip people up?`,
      (topic: string) => `${capitalize(topic).replace(/[.,;:!?]+$/, '')}: are you doing it right?`,
      (topic: string) => `What actually matters about ${lowerFirst(topic)}?`,
    ],
    context: [
      'This is the part that changes the result.',
      "Small detail, but it decides a lot.",
      'Before anything else, this one.',
      "The bit people skip is right here.",
    ],
    turns: [
      "And here's where the pattern shows.",
      'This is the part that matters most.',
      'From here it all connects.',
      'This is the key.',
    ],
    recapLead: 'So,',
    recapJoin: 'then',
    recapLast: 'and',
    softClose: 'Hope that helps.',
    ordinals: ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'],
  },
} as const;

/** `Pertama, …` so a numbered read is clear; Opsi 2 keeps the sentence bare and direct. */
function withOrdinal(sentence: string, ordinal: string): string {
  const body = sentence.replace(/[.!?]+$/, '');
  return endSentence(`${ordinal}, ${lowerFirst(body)}`);
}

/**
 * Compile a brief into a beat plan. Content beats (topic sentence, points, CTA) are always kept;
 * framing beats are added by priority while the narration budget allows, which keeps a two-line
 * brief spoken for the full target and a long brief from being padded into noise.
 */
export function buildStoryPlan(input: StoryInput): StoryPlan {
  const language = input.language;
  const framing = FRAMING[language];
  const seed = hash(`${input.brief}|${input.variant}|${input.variant === 'opsi-2' ? 'fast' : 'clean'}`);
  const shape = detectStoryShape(input.brief, input.points.length);
  const topic = input.topic.trim() || (language === 'en' ? 'this idea' : 'ide ini');
  const calm = input.calm === true;
  const pointCount = input.points.length;

  const beats: StoryBeat[] = [];
  let beatIndex = 0;
  const push = (kind: StoryBeatKind, label: string, spoken: string, priority: number) => {
    if (!spoken.trim()) return;
    beats.push({ id: `beat-${beatIndex++}`, kind, label: label.trim(), spoken: spoken.trim(), priority });
  };

  // Numbered prompts are ordered explicitly; a direct Opsi 2 read skips the ordinals.
  const ordinal = input.variant === 'opsi-1' && pointCount > 1;
  const spokenPoint = (point: string) => endSentence(capitalize(point.replace(/[.!?]+$/, '').trim()));

  // Content first, in the brief's own order. Framing is optional connective tissue that is added
  // only when the spoken budget would otherwise leave a long silence — never one restatement and
  // one bridge per point, which is what made every video read as the same outline.
  const question = calm || shape === 'story' || shape === 'listicle'
    ? pick(framing.questions, seed, 1)(topic)
    : '';
  const opener = shape === 'howto'
    ? pick([
        language === 'id' ? `${capitalize(topic)}, kita urut dari awal.` : `${capitalize(topic)}, step by step from the start.`,
        pick(framing.openers, seed, 2)(topic),
      ], seed, 3)
    : pick(framing.openers, seed, 2)(topic);

  // One intro, not two: a question hook already names the topic, so the opener would only repeat it.
  const useQuestion = Boolean(question) && input.variant === 'opsi-1';
  if (useQuestion && question) push('hook', shorten(topic, 7), question, 2);
  else push('context', shorten(topic, 7), opener, 2);

  if (!pointCount) {
    // Single statement: speak it as-is after the opener instead of inventing a point list.
    const context = pick(framing.context, seed, 5);
    push('point', shorten(topic, 6), endSentence(context), 0);
  }

  input.points.forEach((point, index) => {
    const sentence = spokenPoint(point);
    push('point', shorten(point, 6), ordinal ? withOrdinal(sentence, framing.ordinals[index] || framing.ordinals[framing.ordinals.length - 1]) : sentence, 0);
  });

  if (pointCount >= 2) {
    // A pivot is offered for story/compare shapes and for a one-idea read; a how-to should stay a
    // how-to, so no forced turn there.
    if (shape !== 'howto') push('turn', '', pick(framing.turns, seed, shape === 'compare' ? 31 : 30), 5);
  } else {
    push('turn', '', pick(framing.turns, seed, 32), 5);
  }

  // A recap only earns its place on a longer, calm numbered read; a tight short ends on its content.
  if (calm && pointCount >= 3 && shape === 'listicle') {
    const recapPoints = input.points.map((point) => shorten(point, calm ? 10 : 20).replace(/[.!?]+$/, ''));
    const recap = endSentence(
      `${framing.recapLead} ${recapPoints
        .map((point, index) => (index === 0
          ? lowerFirst(point)
          : `${index === recapPoints.length - 1 && index > 1 ? framing.recapLast : framing.recapJoin} ${lowerFirst(point)}`))
        .join(', ')}`,
    );
    push('recap', '', recap, 6);
  }

  const cta = input.cta?.trim();
  if (cta) push('cta', shorten(cta, 6), endSentence(capitalize(cta)), 0);
  else if (calm) push('cta', '', framing.softClose, 7);

  // Keep every content beat, then add at most a couple of framing beats if the read is still far
  // below its budget. A calm read may run slightly over so the tail is not silent.
  const budgetWords = Math.max(14, Math.min(500, Math.round(input.durationSec * (calm ? (language === 'id' ? 1.5 : 2.1) : 3.5))));
  const ceiling = Math.round(budgetWords * (calm ? 1.08 : 1));
  const kept = new Set<StoryBeat>(beats.filter((beat) => beat.priority === 0));
  let used = [...kept].reduce((sum, beat) => sum + countWords(beat.spoken), 0);
  const maxFraming = calm ? 4 : 3;
  let framingAdded = 0;
  for (const beat of [...beats].filter((item) => item.priority > 0).sort((a, b) => a.priority - b.priority)) {
    if (used >= budgetWords || framingAdded >= maxFraming) break;
    const count = countWords(beat.spoken);
    if (used + count > ceiling) continue;
    kept.add(beat);
    used += count;
    framingAdded += 1;
  }
  const ordered = beats.filter((beat) => kept.has(beat));
  const script = ordered.map((beat) => beat.spoken).join(' ');
  const title = /^\S.*\?$/.test(question) && countWords(question) <= 8 ? question : undefined;

  return {
    shape,
    language,
    variant: input.variant,
    topic,
    points: input.points.map((point) => shorten(point, 5)),
    ...(title ? { title } : {}),
    ...(cta ? { cta } : {}),
    beats: ordered,
    script,
  };
}

/**
 * Give every beat a real start/end inside the spoken length, weighted by its word count. Their
 * start frames are what overlays and SFX cues use, so a layer never lands on a different sentence
 * than the one it illustrates.
 */
export function timeStoryBeats(plan: StoryPlan, durationSec: number, fps: number): StoryBeatTiming[] {
  const safeFps = fps > 0 ? fps : 30;
  const total = Math.max(0.6, durationSec);
  const weights = plan.beats.map((beat) => Math.max(1, countWords(beat.spoken)));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  // A tiny lead-in keeps the first overlay from colliding with frame 0's fade.
  const lead = Math.min(0.12, total * 0.03);
  const usable = Math.max(0.2, total - lead);
  let cursor = lead;
  return plan.beats.map((beat, index) => {
    const startSec = cursor;
    const endSec = Math.min(total, cursor + (weights[index] / weightSum) * usable);
    cursor = endSec;
    const startFrame = Math.max(0, Math.round(startSec * safeFps));
    const endFrame = Math.max(startFrame + 1, Math.round(endSec * safeFps));
    return {
      ...beat,
      startSec,
      endSec,
      startFrame,
      durationInFrames: Math.max(1, endFrame - startFrame),
    };
  });
}

export type StoryScreenBeats = {
  hook: string;
  title?: string;
  points: string[];
  /** Label of the pivot/recap beat, when the arc has one. */
  emphasis: string;
  cta?: string;
  /** Beat timings in order, for overlay placement. */
  timings: StoryBeatTiming[];
};

/** Short screen copy for a plan, plus the timings that place it. */
export function storyScreenBeats(plan: StoryPlan, durationSec: number, fps: number): StoryScreenBeats {
  const timings = timeStoryBeats(plan, durationSec, fps);
  const points = timings.filter((beat) => beat.kind === 'point' && beat.label);
  const turn = timings.find((beat) => beat.kind === 'turn');
  const recap = timings.find((beat) => beat.kind === 'recap');
  const cta = timings.find((beat) => beat.kind === 'cta');
  const hookBeat = timings.find((beat) => beat.kind === 'hook');
  const ctaText = plan.cta;
  return {
    hook: (hookBeat || timings[0])?.label || shorten(plan.topic, 7),
    ...(plan.title ? { title: plan.title } : {}),
    points: points.map((beat) => beat.label),
    emphasis: turn?.label || recap?.label || points[points.length - 1]?.label || shorten(plan.topic, 6),
    ...(ctaText ? { cta: ctaText } : {}),
    timings,
  };
}

/**
 * SFX cues derived from the same beat timings: intro hit on the opener, a light notice on the
 * first point, an accent on the middle point, a transition/punchline on the turn, and an ambient
 * bed under longer reads. A prompt with no turn gets its punchline on the last point, so the loud
 * beat always lands on a spoken beat instead of a fixed percentage of the runtime.
 */
export function storyCues(timings: StoryBeatTiming[], durationSec: number, variant: StoryVariant): StoryCue[] {
  const cues: StoryCue[] = [];
  // One hit per moment: a short scene must not stack an intro, an accent and a punchline together.
  const push = (role: StoryCueRole, atSec: number, volume: number) => {
    if (atSec >= durationSec - 0.3) return;
    if (cues.some((cue) => Math.abs(cue.atSec - atSec) < 0.5)) return;
    cues.push({ role, atSec: Math.max(0, Math.round(atSec * 1000) / 1000), volume });
  };
  const points = timings.filter((beat) => beat.kind === 'point');
  const turn = timings.find((beat) => beat.kind === 'turn');
  const recap = timings.find((beat) => beat.kind === 'recap');
  const cta = timings.find((beat) => beat.kind === 'cta');

  push('intro', 0.02, 0.4);
  if (durationSec >= 8) push('ambient', 0, 0.14);
  if (durationSec >= 18) push('notice', (timings[0]?.endSec ?? 0.6), 0.26);
  if (points.length >= 2) push('accent', points[Math.floor(points.length / 2)].startSec, 0.42);
  else if (points.length === 1) push('accent', points[0].startSec, 0.4);
  if (turn) push('transition', turn.startSec, variant === 'opsi-2' ? 0.42 : 0.34);
  // The loud beat lands on the sentence *after* the turn (recap/CTA), so it does not double up on
  // the wipe whoosh; a plan without a turn puts it on its last point.
  const punchAt = turn
    ? recap?.startSec ?? cta?.startSec
    : points[points.length - 1]?.startSec;
  if (punchAt !== undefined && durationSec >= 4) push('punchline', Math.max(0.6, punchAt), 0.4);
  return cues.sort((a, b) => a.atSec - b.atSec);
}

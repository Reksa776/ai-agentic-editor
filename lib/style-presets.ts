import type { CartoonEffect, CartoonPose } from '../types/timeline';

/**
 * Style presets compile a reference look (tempo, motion language, cartoon placement, narration tone)
 * into concrete numbers used by the local overlay builder, the option configs, the agent prompt and
 * the voice-over pipeline. `auto` keeps the previous behaviour: pacing is inferred from the brief,
 * skills and reference notes.
 */
export const STYLE_PRESETS = ['auto', 'slow-explainer'] as const;
export type StylePreset = (typeof STYLE_PRESETS)[number];

export type StylePresetNarration = {
  pace: 'calm';
  /** Playback rate applied by the TTS providers (1 = neutral). */
  rate: number;
  /** One idea per sentence: short clauses are what keep a calm read from sounding rushed. */
  maxWordsPerSentence: number;
};

export type StylePresetCartoon = {
  x: number;
  y: number;
  scale: number;
  /** Wave for the intro, point for a key point. */
  poses: CartoonPose[];
  effect: CartoonEffect;
  /** The one loud comic beat, reserved for the punchline near the end. */
  punchlineEffect: CartoonEffect;
  speechMaxWords: number;
};

export type StylePresetSpec = {
  id: 'slow-explainer';
  label: string;
  description: string;
  /** Visual beats per minute; a slow long take is ~5. */
  cutsPerMinute: number;
  /** Default target duration when the brief does not name one. */
  targetSeconds: number;
  /** How long one visual beat may hold before a new overlay replaces it. */
  minHoldSeconds: number;
  /** Spacing between highlighted main points. */
  overlayCadenceSeconds: number;
  /** Opening title card length. */
  titleSeconds: number;
  /** Long takes keep their pauses instead of trimming every gap. */
  silenceThresholdSeconds: number;
  wordsPerCaption: number;
  palette: string[];
  cartoon: StylePresetCartoon;
  narration: StylePresetNarration;
  /** Direction injected into the AI Director prompt. */
  direction: string[];
};

export const SLOW_EXPLAINER: StylePresetSpec = {
  id: 'slow-explainer',
  label: 'Slow explainer · long take',
  description:
    'Tempo lambat ±5 beat visual/menit (long take), title card dengan reveal halus, highlight bertahap pada poin utama, karakter kartun di kanan dengan speech bubble + comic effect di punchline, narasi tenang ±38 detik.',
  cutsPerMinute: 5,
  targetSeconds: 38.4,
  minHoldSeconds: 11,
  overlayCadenceSeconds: 12,
  titleSeconds: 6.4,
  silenceThresholdSeconds: 2.6,
  wordsPerCaption: 4,
  palette: ['#facc15', '#7dd3fc', '#f0abfc'],
  cartoon: {
    x: 79,
    y: 42,
    scale: 0.58,
    poses: ['wave', 'point'],
    effect: 'sparkle',
    punchlineEffect: 'burst',
    speechMaxWords: 7,
  },
  narration: { pace: 'calm', rate: 0.94, maxWordsPerSentence: 14 },
  direction: [
    'Style reference: slow explainer / long take (~5 visual beats per minute). Use its tempo and calm tone as a starting point; adapt it when the brief needs a different shape.',
    '- Hold each visual for 10-14 seconds. No wipe/zoom transitions and at most one new overlay per beat; small measured pauses between points are part of the style.',
    '- Open with one clean title card that reveals smoothly (soft fade/rise, no spin, no slide) and then holds while the narration starts.',
    '- Mark each main point with a highlight marker on its own beat, one point at a time, and keep every layer inside y 14-72.',
    '- Keep the expressive cartoon character on the upper right (x ≈ 76-82, y ≈ 38-46, scale ≈ 0.55-0.65) with a wave/point pose and a short speech bubble, clear of the y 58-68 highlight lane; save the comic effect for the punchline near the end.',
    '- Narration stays calm: short sentences, a pause between points, and a soft CTA at the end (~38 seconds total).',
  ],
};

export const STYLE_PRESET_CATALOG: Array<{ value: StylePreset; label: string; description: string }> = [
  {
    value: 'auto',
    label: 'Auto (ikut brief & referensi)',
    description: 'Pacing, motion dan narasi mengikuti brief, skill aktif, serta catatan video referensi.',
  },
  {
    value: SLOW_EXPLAINER.id,
    label: SLOW_EXPLAINER.label,
    description: SLOW_EXPLAINER.description,
  },
];

/** Unknown/empty values fall back to `auto`, so an old client never breaks a generation. */
export function normalizeStylePreset(value: unknown): StylePreset {
  return typeof value === 'string' && (STYLE_PRESETS as readonly string[]).includes(value)
    ? (value as StylePreset)
    : 'auto';
}

export function stylePresetSpec(preset: StylePreset | undefined | null): StylePresetSpec | null {
  return preset === SLOW_EXPLAINER.id ? SLOW_EXPLAINER : null;
}

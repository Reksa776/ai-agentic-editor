import { randomUUID } from 'node:crypto';
import {
  CARTOON_CHARACTERS, CARTOON_EFFECTS, CARTOON_EXPRESSIONS, CARTOON_PALETTES, CARTOON_POSES, CARTOON_PRESETS,
  MOTION_GRAPHIC_PRESETS,
  type CartoonClip, type CartoonCharacter, type CartoonEffect, type CartoonExpression, type CartoonPalette,
  type CartoonPose, type CartoonPreset, type MotionGraphicClip, type MotionGraphicPreset, type MotionGraphicDirection,
  type Timeline, type Transcript,
} from '../types/timeline';
import type { Skill } from './skills';
import { SLOW_EXPLAINER } from './style-presets';

export type OverlayPresetInfo<T extends string> = { value: T; label: string; description: string };

export const MOTION_GRAPHIC_CATALOG: Array<OverlayPresetInfo<MotionGraphicPreset>> = [
  { value: 'title', label: 'Title card', description: 'Animated title + subtitle chip with an accent underline.' },
  { value: 'hook', label: 'Hook card', description: 'Punchy oversized hook line that lands in the first frame.' },
  { value: 'callout', label: 'Callout badge', description: 'Badge/pointer callout for promos, highlights and tips.' },
  { value: 'kinetic', label: 'Kinetic text', description: 'Word-by-word kinetic typography with a moving emphasis.' },
  { value: 'progress', label: 'Progress bar', description: 'Segmented progress bar with a label and glow.' },
  { value: 'highlight', label: 'Highlight marker', description: 'Marker sweep that highlights a key phrase.' },
  { value: 'steps', label: 'Numbered points', description: 'Stacked 1/2/3 badges that build one beat apart (text: "label | label | label").' },
  { value: 'wipe', label: 'Wipe transition', description: 'Full-frame colour wipe used between beats.' },
  { value: 'zoom', label: 'Zoom transition', description: 'Full-frame zoom/brightness transition.' },
  { value: 'image', label: 'Backdrop plate', description: 'Full-frame still from the raw asset library, behind every other layer; used for footage-free scenes.' },
  { value: 'sticker', label: 'Sticker overlay', description: 'Positioned transparent SVG/PNG from the raw asset library (star, badge, arrow, underline, frame).' },
];

export const CARTOON_PRESET_CATALOG: Array<OverlayPresetInfo<CartoonPreset>> = [
  { value: 'character', label: 'Character', description: 'Layered cartoon character with pose, expression, blink and idle motion.' },
  { value: 'prop', label: 'Prop / mascot', description: 'Comic prop (star/burst) with a bouncing entrance.' },
  { value: 'effect', label: 'Comic effect', description: 'Speed lines, burst, sparkles or impact banner.' },
  { value: 'popup', label: 'Comic popup', description: 'Speech/emphasis bubble with comic burst.' },
];

export const CARTOON_CHARACTER_CATALOG: Array<OverlayPresetInfo<CartoonCharacter>> = [
  { value: 'milo', label: 'Milo', description: 'Friendly round hero with a warm palette.' },
  { value: 'luna', label: 'Luna', description: 'Expressive hero with a cool palette.' },
  { value: 'zap', label: 'Zap', description: 'High-energy mascot with a lightning accent.' },
];

export const CARTOON_POSE_LABELS: Record<CartoonPose, string> = {
  idle: 'Idle breathing', wave: 'Wave', point: 'Point', run: 'Run', jump: 'Jump', celebrate: 'Celebrate',
};
export const CARTOON_EXPRESSION_LABELS: Record<CartoonExpression, string> = {
  happy: 'Happy', excited: 'Excited', surprised: 'Surprised', thinking: 'Thinking', wink: 'Wink',
};
export const CARTOON_EFFECT_LABELS: Record<CartoonEffect, string> = {
  none: 'None', 'comic-lines': 'Comic lines', burst: 'Burst', sparkle: 'Sparkle', impact: 'Impact text',
};
export const CARTOON_PALETTE_LABELS: Record<CartoonPalette, string> = {
  sunset: 'Sunset', neon: 'Neon', candy: 'Candy', comic: 'Comic',
};

/** Compact instructions injected into every Claude Code prompt. */
export const OVERLAY_AGENT_GUIDE = [
  'Motion graphics and cartoon overlays are timeline tracks, not extra video clips.',
  `Motion graphic presets: ${MOTION_GRAPHIC_CATALOG.map((preset) => `${preset.value} (${preset.description})`).join('; ')}.`,
  'Raw assets: a local library of sound FX, transparent stickers and background plates is staged in the project `assets/` folder. Call `list_raw_assets` for the exact ids/paths, `add_sfx` for at most 3 short hits (volume 0.3-0.5 under the narration) and `add_motion_graphic` with preset `sticker` or `image` plus `assetFilename` (e.g. assets/overlays/sticker-star.svg). Never stretch an SFX past its real duration.',
  `Cartoon presets: ${CARTOON_PRESET_CATALOG.map((preset) => `${preset.value} (${preset.description})`).join('; ')}.`,
  `Cartoon characters: ${CARTOON_CHARACTER_CATALOG.map((character) => character.value).join(', ')}. Poses: ${CARTOON_POSES.join(', ')}. Expressions: ${CARTOON_EXPRESSIONS.join(', ')}. Effects: ${CARTOON_EFFECTS.join(', ')}. Palettes: ${CARTOON_PALETTES.join(', ')}.`,
  'Layering rules that make the edit feel like modern TikTok/Reels (1080x1920):',
  '- Alternate presets instead of repeating one (hook → callout → kinetic → highlight → wipe/zoom), roughly every 1.5–3 seconds so the cut follows the narration beats.',
  '- Vertical safe zone: keep text between y 14 and y 72. y < 12 is under the status bar, y > 74 is covered by the TikTok/IG action bar, the right icon column and the caption band.',
  '- Lanes: headlines y ≈ 18–32, emphasis/kinetic y ≈ 52–66, thin progress bar only at y 5–10. Cartoons sit at y 46–58 and never in the same lane as a headline.',
  '- Use `steps` for the numbered points (poin 1/2/3) of a structured explanation; it builds the badges one beat apart.',
  '- Captions run 3–5 words per chunk with the spoken word highlighted, so time a callout to the caption chunk it names.',
  '- Vary timing, duration, accent colour and rotation between clips, and use `keyframes` for a pop/slide/rise entrance so no two clips enter the same way.',
  '- Use duplicates of the same spot only if the earlier clip has already ended.',
  'Keep text short (2–6 words) and make Opsi 1 (structured, informative) clearly different from Opsi 2 (kinetic, punchy).',
].join('\n');

export const OVERLAY_ENUMS = {
  motionGraphics: MOTION_GRAPHIC_PRESETS,
  cartoonPresets: CARTOON_PRESETS,
  cartoonCharacters: CARTOON_CHARACTERS,
  cartoonPoses: CARTOON_POSES,
  cartoonExpressions: CARTOON_EXPRESSIONS,
  cartoonEffects: CARTOON_EFFECTS,
  cartoonPalettes: CARTOON_PALETTES,
};

const wordsOf = (transcript: Transcript, count: number) => transcript.words
  .filter((word) => word.word && word.word.trim())
  .slice(0, count)
  .map((word) => word.word.trim())
  .join(' ');

function cleanLine(value: string | undefined, max = 42): string {
  if (!value) return '';
  const cleaned = value.replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}!?.,%]+$/gu, '').trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1).trimEnd()}…` : cleaned;
}

function quotedText(prompt: string): string | undefined {
  const match = /["“”']([^"“”']{2,48})["“”']/.exec(prompt);
  return match?.[1]?.trim();
}

function hookText(projectName: string, transcript: Transcript, prompt: string): string {
  const quoted = quotedText(prompt);
  if (quoted) return cleanLine(quoted);
  const spoken = cleanLine(wordsOf(transcript, 6));
  if (spoken) return spoken;
  return cleanLine(projectName.replace(/[-_]+/g, ' '), 36) || 'MULAI DI SINI';
}

function emphasisText(transcript: Transcript, fallback: string): string {
  const words = transcript.words.filter((word) => word.word.trim());
  if (!words.length) return fallback;
  const start = Math.floor(words.length * 0.45);
  const phrase = cleanLine(words.slice(start, start + 4).map((word) => word.word.trim()).join(' '), 32);
  return phrase || fallback;
}

function overlayText(input: { prompt: string; skills: Skill[]; referenceNote?: string }): string {
  return [input.prompt, input.referenceNote || '', ...input.skills.map((skill) => `${skill.name} ${skill.description} ${skill.rule}`)]
    .join(' ')
    .toLowerCase();
}

type Placement = { start: number; duration: number };

function place(durationFrames: number, fps: number, ratio: number, seconds: number): Placement {
  const start = Math.min(Math.max(0, durationFrames - 1), Math.round(durationFrames * ratio));
  const duration = Math.max(1, Math.min(Math.round(fps * seconds), durationFrames - start));
  return { start, duration };
}

/** Stable hash so one prompt always compiles to the same (but non-repetitive) layer layout. */
function seedFrom(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

const pick = <T,>(items: readonly T[], seed: number, offset = 0): T => items[Math.abs(seed + offset) % items.length];

const baseMotion = {
  kind: 'motion-graphic' as const,
  x: 50,
  y: 30,
  scale: 1,
  rotation: 0,
  opacity: 1,
  easing: 'easeOut' as const,
  speed: 1,
};

const baseCartoon = {
  kind: 'cartoon' as const,
  x: 76,
  y: 56,
  scale: 0.62,
  rotation: 0,
  opacity: 1,
  easing: 'spring' as const,
  speed: 1,
};

function motion(preset: MotionGraphicPreset, timing: Placement, props: Partial<MotionGraphicClip>): MotionGraphicClip {
  return {
    id: randomUUID(),
    ...baseMotion,
    preset,
    startFrame: timing.start,
    durationInFrames: timing.duration,
    ...props,
  };
}

function cartoon(preset: CartoonPreset, timing: Placement, props: Partial<CartoonClip>): CartoonClip {
  return {
    id: randomUUID(),
    ...baseCartoon,
    preset,
    startFrame: timing.start,
    durationInFrames: timing.duration,
    ...props,
  };
}

export type LocalOverlayInput = {
  timeline: Pick<Timeline, 'name' | 'fps'>;
  transcript: Transcript;
  prompt: string;
  skills: Skill[];
  referenceNote?: string;
  durationFrames: number;
  variant: 'opsi-1' | 'opsi-2';
  /** `slow` = long-take explainer style: one held title card, then one highlight per main point. */
  pacing?: 'standard' | 'slow';
  /**
   * Set for footage-free options: the target scene length that one animation layer must span, so the
   * empty video track still yields a composition with a real duration.
   */
  sceneFrames?: number;
  /** Frame where the voice over ends; a held tail after it must not push the closing CTA past the read. */
  voiceEndFrame?: number;
  /** On-screen beats taken from the generated voice-over script, so overlays match the narration. */
  narration?: { hook: string; callout: string; emphasis: string; points?: string[]; title?: string; cta?: string };
  /**
   * Project-relative raw assets already staged by `planRawAssets`: a background plate for a
   * footage-free scene and one transparent sticker for the graphic beat.
   */
  rawAssets?: { image?: string; sticker?: string };
};

/** Lanes keep text clear of the bottom caption band (y ≈ 76–96) and of each other. */
const HEADLINE_LANES = [20, 24, 18] as const;
const EMPHASIS_LANES = [60, 64, 68] as const;
const PROGRESS_LANE = 7;

/**
 * Deterministically compile prompt/skills/transcript context into overlay tracks.
 *
 * The AI Director can produce the same clips through the MCP tools; this keeps local fallback
 * generation useful without Claude. Layers alternate presets, lanes, accents and timings (seeded by
 * the brief) so the fallback does not look like one repeated card, and every text layer stays above
 * the caption safe zone.
 */
export function buildLocalOverlays(input: LocalOverlayInput): { motionGraphics: MotionGraphicClip[]; cartoons: CartoonClip[] } {
  const fps = input.timeline.fps || 30;
  const durationFrames = Math.max(1, input.durationFrames);
  const seconds = durationFrames / fps;
  const context = overlayText(input);
  const energetic = input.variant === 'opsi-2' || /\bfast|cepat|energetic|high energy|punchy\b/.test(context);
  const bold = /\bbold|hormozi|kuning|yellow|viral|promo\b/.test(context);
  const suppressed = /\btanpa motion|no motion graphics?|tanpa overlay|plain video|clean tanpa teks\b/.test(context);
  const wantsCartoon = /\bcartoon|kartun|animasi|animat|komik|comic|karakter|character|maskot|mascot|speech bubble\b/.test(context);
  const slow = input.pacing === 'slow';
  const noCartoon = /\btanpa kartun|no cartoon|without cartoon\b/.test(context);

  const seed = seedFrom(`${input.prompt}|${input.timeline.name}|${input.variant}`);
  const palette = bold ? ['#fde047', '#fb923c', '#f9a8d4'] : energetic ? ['#22d3ee', '#a3e635', '#f472b6'] : ['#c4b5fd', '#a3e635', '#f0abfc'];
  const accent = pick(palette, seed);
  const secondAccent = pick(palette, seed, 1) === accent ? pick(palette, seed, 2) : pick(palette, seed, 1);
  const motionGraphics: MotionGraphicClip[] = [];
  const cartoons: CartoonClip[] = [];
  const narration = input.narration;

  const hook = cleanLine(narration?.hook || hookText(input.timeline.name, input.transcript, input.prompt), 42);
  const calloutText = cleanLine(narration?.callout || (energetic ? emphasisText(input.transcript, 'JANGAN SKIP') : 'SIMPAN VIDEO INI'), 40);
  const emphasis = cleanLine(narration?.emphasis || emphasisText(input.transcript, hook), 40);
  const projectLabel = cleanLine(input.timeline.name.replace(/[-_]+/g, ' '), 30);

  // 0. Footage-free scenes open on a real still from the raw asset library instead of only the flat
  // gradient backdrop. It is pushed first so it renders under every other layer and never covers copy.
  if (!suppressed && input.sceneFrames && input.rawAssets?.image) {
    motionGraphics.push(motion('image', { start: 0, duration: durationFrames }, {
      src: input.rawAssets.image,
      x: 50,
      y: 50,
      scale: 1,
      rotation: 0,
      opacity: 1,
      entrance: 'gentle',
    }));
  }

  if (!suppressed && durationFrames >= 4 && slow) {
    // Slow long take: a held title card, one highlight per main point (~5 beats/minute), then a soft
    // closing CTA. No wipe/zoom breaks and no badge every 2 seconds, because the take is the edit.
    const slowSpec = SLOW_EXPLAINER;
    const titleFrames = Math.min(
      durationFrames - 1,
      Math.round(fps * Math.min(slowSpec.titleSeconds, Math.max(2.5, seconds * 0.24))),
    );
    const slowPoints = (narration?.points || []).map((point) => cleanLine(point, 30)).filter(Boolean).slice(0, 3);
    // No listed points: one highlight from the narration, never the same line twice.
    const beats = slowPoints.length ? slowPoints : [...new Set([emphasis, calloutText].filter(Boolean))].slice(0, 1);
    // The reference opens on the topic as a question ("BUTTER SUHU RUANG?"), not on point 1.
    const slowTitle = cleanLine(narration?.title || hook, 42);
    const slowAccent = slowSpec.palette[0];

    // 1. Clean title card: a slow fade/rise with the underline sweep, held while the read starts.
    motionGraphics.push(motion('title', { start: 0, duration: titleFrames }, {
      text: slowTitle,
      subtext: projectLabel,
      accent: slowAccent,
      x: 50,
      y: 22,
      scale: 1,
      rotation: 0,
      easing: 'easeInOut',
      entrance: 'gentle',
      keyframes: [
        { frame: 0, scale: 0.97, opacity: 0 },
        { frame: Math.max(4, Math.round(fps * 0.85)), scale: 1, opacity: 1 },
      ],
    }));

    // 2. One continuous progress line for the whole scene: a held beat, not a new card.
    motionGraphics.push(motion('progress', { start: 0, duration: durationFrames }, {
      text: 'PROGRESS',
      accent: slowAccent,
      x: 50,
      y: PROGRESS_LANE,
      scale: 0.86,
      entrance: 'gentle',
    }));

    // 3. Main points, one per long-take beat. They are spread across the scene (not on a fixed 12s
    // grid) so every point lands exactly once, each hold stays inside the preset cadence and no two
    // markers — or the closing CTA — ever overlap.
    // The closing card starts while the CTA is still being spoken (≈2.6s before the read ends), even
    // when the scene holds a few seconds past the narration to reach its target length.
    const ctaReserve = Math.max(
      Math.round(fps * 4.6),
      input.voiceEndFrame ? durationFrames - input.voiceEndFrame + Math.round(fps * 2.6) : 0,
    );
    const beatSpan = Math.max(0, durationFrames - titleFrames - ctaReserve);
    const beatCount = Math.min(3, beats.length);
    const beatGap = beatCount
      ? Math.min(Math.round(fps * slowSpec.overlayCadenceSeconds), Math.floor(beatSpan / beatCount))
      : 0;
    const beatHold = Math.max(Math.round(fps * 3), Math.min(Math.round(fps * slowSpec.minHoldSeconds), beatGap - Math.round(fps)));
    for (let index = 0; index < beatCount; index += 1) {
      if (beatGap < Math.round(fps * 3)) break;
      const start = titleFrames + index * beatGap;
      const room = durationFrames - start;
      if (room < Math.round(fps * 2.5)) break;
      motionGraphics.push(motion('highlight', { start, duration: Math.min(beatHold, room) }, {
        text: beats[index],
        subtext: `POIN ${index + 1}`,
        accent: index % 2 === 1 ? secondAccent : slowAccent,
        x: 46,
        y: EMPHASIS_LANES[index % EMPHASIS_LANES.length],
        scale: 0.96,
        rotation: 0,
        easing: 'easeInOut',
        entrance: 'gentle',
      }));
    }

    // 4. Soft CTA on the last beat, never a shouted badge. It starts exactly at the reserved tail
    // used to space the point markers, so no marker can run into it.
    const ctaStart = Math.min(
      durationFrames - 1,
      Math.max(titleFrames + Math.round(fps), durationFrames - ctaReserve),
    );
    if (durationFrames - ctaStart >= Math.round(fps * 2.5)) {
      motionGraphics.push(motion('callout', { start: ctaStart, duration: durationFrames - ctaStart }, {
        // The brief's own CTA when it has one; otherwise a soft generic save line.
        text: cleanLine(narration?.cta || narration?.callout || beats[0] || hook, 28),
        subtext: narration?.cta ? undefined : 'SIMPAN UNTUK NANTI',
        accent: slowAccent,
        direction: 'right',
        // Left of the character column (x ≈ 79) so the closing CTA never sits on top of it.
        x: 34,
        y: 34,
        scale: 0.9,
        rotation: 0,
        entrance: 'gentle',
      }));
    }
  } else if (!suppressed && durationFrames >= 4) {
    // 1. Headline/hook, with a keyframed pop so the opening never just fades in.
    const titleTiming = place(durationFrames, fps, 0, Math.min(2.8, Math.max(1.2, seconds * 0.9)));
    motionGraphics.push(motion(energetic ? 'hook' : 'title', titleTiming, {
      text: hook,
      subtext: energetic ? 'TONTON SAMPAI HABIS' : projectLabel,
      accent,
      x: 50,
      y: pick(HEADLINE_LANES, seed),
      scale: energetic ? 1.06 : 1,
      rotation: energetic ? pick([-3, -1.5, 2], seed, 1) : 0,
      keyframes: [
        { frame: 0, scale: energetic ? 0.72 : 0.88, rotation: energetic ? -5 : -1.5 },
        { frame: Math.max(2, Math.round(fps * 0.2)), scale: energetic ? 1.09 : 1.04 },
        { frame: Math.max(4, Math.round(fps * 0.42)), scale: 1, rotation: energetic ? 0 : 0 },
      ],
    }));

    // 2. Slim top progress bar: labels the scene without touching the caption band.
    motionGraphics.push(motion('progress', place(durationFrames, fps, 0.02, Math.min(6, seconds)), {
      text: energetic ? 'ENERGY' : 'PROGRESS',
      accent,
      x: 50,
      y: PROGRESS_LANE,
      scale: 0.86,
    }));

    // 3. Callout on the first key beat, moved to its own lane/side.
    if (seconds >= 3) {
      motionGraphics.push(motion('callout', place(durationFrames, fps, energetic ? 0.32 : 0.4, 2.2), {
        text: calloutText,
        subtext: energetic ? 'HIGHLIGHT' : 'POIN PENTING',
        accent: energetic ? secondAccent : accent,
        direction: pick<MotionGraphicDirection>(['right', 'down', 'left'], seed, 2),
        x: pick([34, 50, 64], seed, 3),
        y: pick(HEADLINE_LANES, seed, 1) + 12,
      }));
    }

    // 4. Kinetic emphasis (energetic) or a marker sweep (structured) in the lower emphasis lane.
    if (seconds >= 5) {
      motionGraphics.push(motion(energetic ? 'kinetic' : 'highlight', place(durationFrames, fps, energetic ? 0.56 : 0.64, 2.6), {
        text: emphasis,
        subtext: energetic ? undefined : cleanLine(narration?.callout || 'CATAT INI', 20),
        accent: secondAccent,
        textColor: '#ffffff',
        x: 50,
        y: pick(EMPHASIS_LANES, seed, 2),
        rotation: energetic ? pick([-1.5, 1.5], seed, 1) : 0,
      }));
    }

    // 4b. Numbered points (poin 1/2/3) from the narration: a structured option gets the list, an
    // energetic one gets it as a punchy countdown. One row lands per beat, never on the caption band.
    const points = (input.narration?.points || []).map((point) => cleanLine(point, 26)).filter(Boolean).slice(0, 3);
    if (points.length >= 2 && seconds >= 5) {
      motionGraphics.push(motion('steps', place(durationFrames, fps, 0.5, Math.min(3.2, Math.max(2, seconds * 0.35))), {
        text: points.join(' | '),
        accent: energetic ? accent : secondAccent,
        align: 'left',
        x: 50,
        // Its own lane between the headline (y ≈ 18–32) and the emphasis lane (y ≈ 60–68).
        y: energetic ? 48 : 46,
        scale: 0.94,
        rotation: energetic ? -1.5 : 0,
      }));
    }

    // 5. A second badge on longer scenes so the middle never goes static.
    if (seconds >= 8) {
      motionGraphics.push(motion('callout', place(durationFrames, fps, 0.76, 2), {
        text: cleanLine(narration?.emphasis || calloutText, 24),
        subtext: energetic ? 'JANGAN SKIP' : 'RANGKUMAN',
        accent,
        direction: pick<MotionGraphicDirection>(['down', 'left', 'right'], seed, 4),
        x: pick([36, 62, 50], seed, 5),
        y: pick(HEADLINE_LANES, seed, 2) + 8,
        rotation: energetic ? 2 : 0,
      }));
    }

    // 6. A single wipe (plus a zoom on energetic cuts) breaks the scene into clear beats.
    if (seconds >= 4) {
      motionGraphics.push(motion('wipe', place(durationFrames, fps, pick([0.46, 0.52], seed), 0.75), {
        accent: energetic ? secondAccent : '#6366f1',
        direction: pick<MotionGraphicDirection>(['right', 'left'], seed, 2),
        x: 50,
        y: 50,
      }));
      if (energetic && seconds >= 6) {
        motionGraphics.push(motion('zoom', place(durationFrames, fps, 0.84, 0.8), {
          accent: '#6366f1',
          x: 50,
          y: 50,
        }));
      }
    }
  }

  // A transparent sticker from the raw asset library adds a graphic beat the CSS presets cannot:
  // it is decorative, so it sits at the edge of the safe zone and never covers the copy lanes.
  if (!suppressed && input.rawAssets?.sticker && durationFrames >= Math.round(fps * 3)) {
    const stickerTiming = slow
      ? { start: Math.max(0, Math.round(durationFrames * 0.08)), duration: Math.min(Math.round(fps * 4), durationFrames) }
      : place(durationFrames, fps, 0.2, 2.6);
    motionGraphics.push(motion('sticker', stickerTiming, {
      src: input.rawAssets.sticker,
      x: slow ? 20 : 84,
      y: slow ? 46 : 34,
      scale: slow ? 0.26 : 0.22,
      rotation: slow ? 0 : pick([-6, 5], seed),
      opacity: slow ? 0.9 : 1,
      entrance: 'gentle',
    }));
  }

  if (!slow && wantsCartoon && seconds >= 2.5) {
    const character = energetic
      ? pick<CartoonCharacter>(['zap', 'luna'], seed)
      : pick<CartoonCharacter>(['milo', 'luna'], seed, 1);
    const pose = energetic
      ? pick<CartoonPose>(['celebrate', 'jump', 'point', 'run'], seed, 1)
      : pick<CartoonPose>(['wave', 'point', 'idle'], seed, 2);
    const expression = energetic
      ? pick<CartoonExpression>(['excited', 'surprised'], seed, 2)
      : pick<CartoonExpression>(['happy', 'wink', 'thinking'], seed, 3);
    const cartoonPalette = energetic
      ? pick<CartoonPalette>(['neon', 'comic'], seed)
      : pick<CartoonPalette>(['candy', 'sunset'], seed, 1);
    const speech = cleanLine(narration?.hook || (energetic ? emphasisText(input.transcript, hook) : hook), 40);
    const characterTiming = place(durationFrames, fps, energetic ? 0.26 : 0.14, Math.min(4.2, Math.max(1.4, seconds - 0.4)));
    cartoons.push(cartoon('character', characterTiming, {
      character,
      pose,
      expression,
      effect: energetic ? 'comic-lines' : 'sparkle',
      palette: cartoonPalette,
      text: speech,
      speechStartFrame: Math.round(fps * 0.35),
      speechEndFrame: Math.max(Math.round(fps * 0.35) + 1, characterTiming.duration - Math.round(fps * 0.3)),
      x: pick([70, 74, 78], seed, 2),
      y: energetic ? 54 : 58,
      scale: energetic ? 0.66 : 0.6,
      rotation: energetic ? pick([-3, 3], seed, 1) : 0,
    }));

    // Every option gets its own comic pop, at a different lane/time from the character.
    cartoons.push(cartoon('popup', place(durationFrames, fps, energetic ? 0.62 : 0.5, 2), {
      text: cleanLine(narration?.callout || quotedText(input.prompt) || 'WOW!', 24),
      subtext: cleanLine(narration?.emphasis || (energetic ? 'MOMEN SERU' : 'CATAT YA'), 24),
      effect: energetic ? 'burst' : 'sparkle',
      palette: energetic ? 'comic' : 'candy',
      x: energetic ? 30 : 32,
      y: pick([30, 34], seed, 1),
      scale: energetic ? 0.8 : 0.72,
      rotation: energetic ? -4 : 3,
    }));

    const effectTiming = place(durationFrames, fps, energetic ? 0.8 : 0.74, 1.8);
    if (effectTiming.start < durationFrames - 2) {
      cartoons.push(cartoon('effect', effectTiming, {
        effect: energetic ? 'impact' : 'sparkle',
        palette: energetic ? 'neon' : 'candy',
        text: energetic ? cleanLine(narration?.emphasis || 'BOOM!', 18) : undefined,
        x: 50,
        y: energetic ? 46 : 40,
        scale: energetic ? 1.1 : 1,
        rotation: energetic ? -6 : 0,
      }));
    }

    // A prop/mascot beat keeps longer scenes from repeating the same character composition.
    if (seconds >= 9) {
      cartoons.push(cartoon('prop', place(durationFrames, fps, 0.9, Math.min(2, seconds * 0.2)), {
        palette: cartoonPalette,
        x: pick([24, 28], seed, 3),
        y: 62,
        scale: 0.5,
        rotation: pick([-6, 6], seed, 1),
      }));
    }
  }

  if (slow && !noCartoon && seconds >= 6) {
    // The character owns the right side of the frame for the whole explanation, with a short speech
    // bubble instead of a caption-sized bubble, and the only comic burst lands on the punchline.
    const slowSpec = SLOW_EXPLAINER;
    const character = pick<CartoonCharacter>(['milo', 'luna'], seed, 1);
    const pose = pick<CartoonPose>(slowSpec.cartoon.poses, seed, 2);
    const cartoonPalette = pick<CartoonPalette>(['candy', 'sunset'], seed, 3);
    const speech = cleanLine(narration?.hook || hook, slowSpec.cartoon.speechMaxWords * 5);
    const characterStart = Math.min(Math.round(fps * 1.2), Math.max(0, durationFrames - Math.round(fps * 4)));
    // The mascot stays for the whole take (it is the anchor of the long shot); only its speech bubble
    // is short, so the comic punchline later lands on a character that is still on screen.
    const characterDuration = Math.max(1, durationFrames - characterStart);
    const speechFrames = Math.min(Math.round(fps * 9), characterDuration - Math.round(fps * 1.2));
    if (characterDuration >= Math.round(fps * 3)) {
      cartoons.push(cartoon('character', { start: characterStart, duration: characterDuration }, {
        character,
        pose,
        expression: 'happy',
        effect: slowSpec.cartoon.effect,
        palette: cartoonPalette,
        text: speech,
        speechStartFrame: Math.round(fps * 0.8),
        speechEndFrame: Math.max(Math.round(fps * 0.8) + 1, speechFrames),
        x: slowSpec.cartoon.x,
        y: slowSpec.cartoon.y,
        scale: slowSpec.cartoon.scale,
        rotation: 0,
        easing: 'easeInOut',
        entrance: 'gentle',
      }));
    }

    // Punchline: the single loud comic beat of the edit. It lands in the top band (like the
    // reference's headline) so it never collides with the character, the point markers or the CTA.
    // It lands right before the closing CTA card (same 4.6s reserve as the motion layer), so the
    // punchline and the CTA never share the screen.
    const punchDuration = Math.min(Math.round(fps * 3.6), durationFrames);
    const ctaReserveFrames = Math.max(
      Math.round(fps * 4.6),
      input.voiceEndFrame ? durationFrames - input.voiceEndFrame + Math.round(fps * 2.6) : 0,
    );
    const punchStart = Math.max(0, Math.min(durationFrames - punchDuration, durationFrames - ctaReserveFrames - punchDuration));
    cartoons.push(cartoon('popup', { start: punchStart, duration: punchDuration }, {
      text: cleanLine(narration?.emphasis || hook, 22),
      subtext: cleanLine(narration?.callout || 'CATAT INI', 22),
      effect: slowSpec.cartoon.punchlineEffect,
      palette: 'comic',
      x: 50,
      y: 18,
      scale: 0.78,
      rotation: 0,
      entrance: 'gentle',
    }));
    cartoons.push(cartoon('effect', { start: punchStart, duration: punchDuration }, {
      effect: 'comic-lines',
      palette: 'candy',
      x: slowSpec.cartoon.x,
      y: slowSpec.cartoon.y - 2,
      scale: 1.05,
      rotation: 0,
      opacity: 0.9,
    }));
  }

  // A footage-free timeline has no video track to define its length: without a layer that reaches the
  // target end frame, the composition would collapse to a single frame.
  if (input.sceneFrames && input.sceneFrames > 1) {
    const covered = [...motionGraphics, ...cartoons].reduce((end, clip) => Math.max(end, clip.startFrame + clip.durationInFrames), 0);
    if (covered < input.sceneFrames) {
      const progressClip = motionGraphics.find((clip) => clip.preset === 'progress');
      const scene = cartoons[0];
      if (progressClip) {
        // Stretch the existing top bar instead of stacking a second, identical one on top of it.
        progressClip.startFrame = 0;
        progressClip.durationInFrames = input.sceneFrames;
      }
      if (scene) {
        // Stretch the lead character into a full-length scene and keep its speech beat inside it.
        scene.startFrame = 0;
        scene.durationInFrames = input.sceneFrames;
        scene.speechStartFrame = Math.round(fps * 0.5);
        scene.speechEndFrame = Math.max(Math.round(fps * 0.5) + 1, input.sceneFrames - Math.round(fps * 0.5));
      } else if (!progressClip) {
        motionGraphics.push(motion('progress', { start: 0, duration: input.sceneFrames }, {
          text: energetic ? 'ENERGY' : 'PROGRESS',
          accent,
          x: 50,
          y: PROGRESS_LANE,
          scale: 0.86,
        }));
      }
    }
  }

  return { motionGraphics, cartoons };
}

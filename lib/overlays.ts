import { randomUUID } from 'node:crypto';
import {
  CARTOON_CHARACTERS, CARTOON_EFFECTS, CARTOON_EXPRESSIONS, CARTOON_PALETTES, CARTOON_POSES, CARTOON_PRESETS,
  MOTION_GRAPHIC_PRESETS,
  type CartoonClip, type CartoonCharacter, type CartoonEffect, type CartoonExpression, type CartoonPalette,
  type CartoonPose, type CartoonPreset, type MotionGraphicClip, type MotionGraphicPreset, type MotionGraphicDirection,
  type MotionGraphicAlign, type Timeline, type Transcript,
} from '../types/timeline';
import type { Skill } from './skills';
import { SLOW_EXPLAINER } from './style-presets';
import type { StoryBeatKind, StoryBeatTiming } from './story';
import { detectScriptLanguage } from './voiceover';

/**
 * True when the brief rules out the mascot cast: an explicit "tanpa kartun" / "no cartoon", a
 * negated cartoon/kids/mascot style ("Jangan menggunakan gaya kartun anak-anak") or a realistic /
 * cinematic-3D look. Such a brief gets painted scenes and silhouettes, never milo/luna/zap.
 */
export function briefRejectsCartoons(brief: string): boolean {
  const text = brief.toLowerCase();
  if (/\b(?:tanpa|no|without)\s+(?:karakter\s+)?(?:kartun|cartoons?|maskot|mascots?)\b/.test(text)) return true;
  if (/\b(?:jangan|bukan|tidak|hindari|no|not|avoid|don'?t|never)\b[^.\n]{0,60}\b(?:kartun|cartoons?|anak-anak|kekanakan|childish|kids?|maskot|mascots?|chibi)\b/.test(text)) return true;
  return /\b(?:semi-realistic|semi realistis|realistis|realistic|photoreal(?:istic)?|unreal engine|live[- ]action)\b/.test(text);
}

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
  { value: 'scene', label: 'Painted scene', description: 'Full-frame painted environment behind every other layer: setting (castle, mountains, forest, city, village, sea, desert, cave, sky, battlefield, interior, space, ruins, field), mood (dawn, day, sunset, golden, night, storm, blood, mist), weather (rain, snow, embers, fog, lightning, stars, ash, fireflies) and a silhouette subject (knight, dragon, army, crowd, figure, birds, ship, king, horse-rider, tree). Use one per location/beat of the story.' },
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

/** Presets that draw copy and therefore obey the safe zone + one-layer-per-lane rule. */
const TEXT_LAYER_PRESETS = new Set<MotionGraphicPreset>(['title', 'hook', 'callout', 'kinetic', 'highlight', 'steps']);
/** Readable vertical band: below the status bar and above the caption/UI band. */
const SAFE_TOP = 15;
const SAFE_BOTTOM = 70;

/**
 * Seeded noise (0..1) and value spread. Placement is compiled per brief: the same brief always gets
 * the same composition, but two briefs, two variants or two narrations never land on one fixed slot.
 */
const noise = (seed: number, salt: number): number => {
  const value = Math.sin((seed % 100000) * 0.0001 * (salt + 1) * 127.1) * 43758.5453;
  return value - Math.floor(value);
};
const spread = (seed: number, salt: number, min: number, max: number): number =>
  Math.round((min + noise(seed, salt) * (max - min)) * 10) / 10;

/** A seeded set of vertical anchors, far enough apart that two stacked beats stay readable. */
function anchorSet(seed: number, salt: number, min: number, max: number, count: number): number[] {
  const values: number[] = [];
  for (let index = 0; index < count * 4 && values.length < count; index += 1) {
    const candidate = spread(seed, salt + index, min, max);
    if (values.every((value) => Math.abs(value - candidate) >= 7)) values.push(candidate);
  }
  return values.length ? values : [Math.round((min + max) / 2)];
}

/** Left/right/centre anchor implied by a horizontal position, so copy hugs its own column. */
const alignFor = (x: number): MotionGraphicAlign => (x < 45 ? 'left' : x > 55 ? 'right' : 'center');

/**
 * Compact instructions injected into every Claude Code prompt. The preset lists are a palette and
 * the layout rules are readability limits; neither is a recipe for a specific video. The director
 * chooses which layer serves each line, so a two-line brief and a ten-beat story can look nothing
 * alike — which is the point.
 */
export const OVERLAY_AGENT_GUIDE = [
  'Motion graphics and cartoon overlays are timeline tracks, not extra video clips.',
  `Motion graphic presets: ${MOTION_GRAPHIC_CATALOG.map((preset) => `${preset.value} (${preset.description})`).join('; ')}. This is a palette: use the preset that fits the line, not a preset order.`,
  'Backdrops: when the brief describes places (a castle, a forest, a city at night, a battlefield…) build the world with `add_motion_graphic` preset `scene` — one painted scene per location or story beat, with setting/mood/weather/subject chosen from the brief, camera keyframes (scale 1→1.15, x drift) and a different composition per beat. The library `image` plates are abstract colour gradients: use them only for abstract explainers, never as the place of a story. If `generate_backdrop` succeeds it returns an AI image for the `image` preset.',
  'Raw assets: a local library of sound FX, transparent stickers and background plates is staged in the project `assets/` folder. Call `list_raw_assets` for the exact ids/paths, `add_sfx` for the hits the edit needs (keep the voice over on top; 0.3-0.5 is a safe level under narration) and `add_motion_graphic` with preset `sticker` or `image` plus `assetFilename` (e.g. assets/overlays/sticker-star.svg). Never stretch an SFX past its real duration.',
  `Cartoon presets: ${CARTOON_PRESET_CATALOG.map((preset) => `${preset.value} (${preset.description})`).join('; ')}.`,
  `Cartoon characters: ${CARTOON_CHARACTER_CATALOG.map((character) => character.value).join(', ')}. Poses: ${CARTOON_POSES.join(', ')}. Expressions: ${CARTOON_EXPRESSIONS.join(', ')}. Effects: ${CARTOON_EFFECTS.join(', ')}. Palettes: ${CARTOON_PALETTES.join(', ')}.`,
  'Content rule: overlay/cartoon copy must be taken from the user brief or the voice-over script only. Preset descriptions, reference/video-style notes and this catalogue are style guidance, never content — never copy their example wording or topics into a video.',
  'Composition constraints (1080x1920) — limits, not a template:',
  '- Vertical safe zone: keep text between y 14 and y 72. y < 12 is under the status bar, y > 74 is covered by the TikTok/IG action bar, the right icon column and the caption band.',
  '- No two layers may overlap in the same area at the same moment. If two ideas share a beat, give them different lanes or stagger them.',
  '- Captions run 3–5 words per chunk with the spoken word highlighted; if you regenerate them, keep that pace.',
  '- Text should stay short enough to read in one glance, but the wording, count and style come from this brief.',
  'There is no required opening card, progress bar, steps badge, recap or fixed overlay cadence. Let the brief decide, and make Opsi 1 and Opsi 2 read as two genuinely different edits.',
  'CARTOON_RULE: The edit still needs a real cartoon performance: a text-only frame is a failed composition. Add at least one `add_cartoon_animation` character for most of the read (pose and expression per beat) and one comic popup/effect, unless the brief says "tanpa kartun" / "no cartoon".',
  'CARTOON_RULE: Choreograph the character instead of parking one drawing in one spot: change its pose, expression and side/position every 2-4 seconds (a character fixed at the same x/y with the same pose for the whole read reads as a static sticker).',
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
  rawAssets?: { image?: string; sticker?: string; /** User-uploaded logo/product: shown larger and longer than a decorative sticker. */ stickerUploaded?: boolean };
  /** Narration beats with real timings: overlays are placed on the sentence they illustrate. */
  beatPlan?: StoryBeatTiming[];
};

/** Lanes keep text clear of the bottom caption band (y ≈ 76–96) and of each other. */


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
  const slow = input.pacing === 'slow';
  const noCartoon = briefRejectsCartoons(context);

  const seed = seedFrom(`${input.prompt}|${input.timeline.name}|${input.variant}`);
  const palette = bold ? ['#fde047', '#fb923c', '#f9a8d4'] : energetic ? ['#22d3ee', '#a3e635', '#f472b6'] : ['#c4b5fd', '#a3e635', '#f0abfc'];
  const accent = pick(palette, seed);
  const secondAccent = pick(palette, seed, 1) === accent ? pick(palette, seed, 2) : pick(palette, seed, 1);
  const motionGraphics: MotionGraphicClip[] = [];
  const cartoons: CartoonClip[] = [];
  const narration = input.narration;
  // Only a plan with real timings can drive placement; otherwise the seeded grid below still applies.
  const planBeats = (input.beatPlan || []).filter((beat) => beat.durationInFrames > 0);
  const planOf = (kind: StoryBeatKind) => planBeats.filter((beat) => beat.kind === kind);

  const hook = cleanLine(narration?.hook || hookText(input.timeline.name, input.transcript, input.prompt), 42);
  const calloutText = cleanLine(narration?.callout || (energetic ? emphasisText(input.transcript, 'JANGAN SKIP') : 'SIMPAN VIDEO INI'), 40);
  const emphasis = cleanLine(narration?.emphasis || emphasisText(input.transcript, hook), 40);
  const projectLabel = cleanLine(input.timeline.name.replace(/[-_]+/g, ' '), 30);

  // Composition, not a grid. The headline anchor, the copy column, the beat band and the mascot side
  // are compiled from this brief/narration/variant, so two options (or two briefs) never open on the
  // same frame. `settleOverlayLayout` still enforces the readable band and non-overlap.
  const heroX = pick([36, 42, 50, 58, 64], seed, 2);
  const heroAlign = alignFor(heroX);
  const headlineLane = spread(seed, 3, 16, 27);
  const midLanes = anchorSet(seed, 9, 28, 45, 3);
  const emphasisLanes = anchorSet(seed, 17, 42, 68, 4);
  // After the first pass through the anchors, each further beat drifts a few percent, so a long read
  // never repeats the exact same y on every cycle (the layout guard still resolves real collisions).
  const beatLane = (index: number) => {
    const anchors = emphasisLanes;
    const base = anchors[index % anchors.length];
    if (index < anchors.length) return base;
    const drift = pick([-6, 6, -9, 9], seed, index);
    return Math.round(Math.min(SAFE_BOTTOM, Math.max(SAFE_TOP, base + (index % 2 ? drift : -drift))) * 10) / 10;
  };
  const midLane = (index: number) => {
    const base = midLanes[index % midLanes.length];
    if (index < midLanes.length) return base;
    const drift = pick([-5, 5], seed, index + 2);
    return Math.round(Math.min(SAFE_BOTTOM, Math.max(SAFE_TOP, base + drift)) * 10) / 10;
  };
  const mascotSide = noise(seed, 5) > 0.5 ? 'right' : 'left';
  const mascotX = mascotSide === 'right' ? spread(seed, 7, 68, 80) : spread(seed, 7, 20, 32);
  const copyX = mascotSide === 'right' ? spread(seed, 23, 27, 40) : spread(seed, 23, 60, 73);
  const copyAlign = alignFor(copyX);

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
    const planHook = planOf('hook')[0];
    const planPoints = planOf('point');
    const planCta = planOf('cta')[0];
    const planTurn = planOf('turn')[0];
    const titleFrames = planHook
      ? Math.max(Math.round(fps * 1.2), Math.min(durationFrames - 1, planHook.durationInFrames))
      : Math.min(
          durationFrames - 1,
          Math.round(fps * Math.min(slowSpec.titleSeconds, Math.max(2.5, seconds * 0.24))),
        );
    const slowPoints = (narration?.points || []).map((point) => cleanLine(point, 30)).filter(Boolean).slice(0, 3);
    // A long take still needs a beat on screen: when the script lists fewer than three points, the
    // remaining highlighted lines are taken from the narration itself (never a preset example).
    const beats = (slowPoints.length >= 2
      ? slowPoints
      : [...new Set([...slowPoints, emphasis, calloutText].filter(Boolean))]
    ).slice(0, 3);
    // The reference opens on the topic as a question ("BUTTER SUHU RUANG?"), not on point 1.
    const slowTitle = cleanLine(narration?.title || hook, 42);
    const slowAccent = slowSpec.palette[0];

    // 1. Clean title card: a slow fade/rise with the underline sweep, held while the read starts.
    motionGraphics.push(motion('title', { start: 0, duration: titleFrames }, {
      text: slowTitle,
      subtext: projectLabel,
      accent: slowAccent,
      align: heroAlign,
      x: heroX,
      y: headlineLane,
      scale: 1,
      rotation: 0,
      easing: 'easeInOut',
      entrance: 'gentle',
      // The opener is already readable on frame 0 (thumbnail + first beat) and settles softly, so a
      // long take never begins on an empty frame.
      keyframes: [
        { frame: 0, scale: 0.97, opacity: 0.62 },
        { frame: Math.max(4, Math.round(fps * 0.6)), scale: 1, opacity: 1 },
      ],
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
    // Fill every beat between the title and the CTA. The cadence caps how long one layer may hold,
    // but the count follows the real narration length, so a 38s read never goes static after point 1.
    const beatCadence = Math.round(fps * slowSpec.overlayCadenceSeconds);
    const beatCount = beatSpan >= Math.round(fps * 3)
      ? Math.max(1, Math.min(6, Math.ceil(beatSpan / beatCadence)))
      : 0;
    const beatGap = beatCount ? Math.floor(beatSpan / beatCount) : 0;
    const beatHold = Math.max(
      Math.round(fps * 3),
      Math.min(Math.round(fps * slowSpec.minHoldSeconds), beatGap - Math.round(fps * 0.6)),
    );
    if (planPoints.length) {
      // Beat-locked long take: each point marker appears exactly when its sentence is spoken.
      planPoints.slice(0, 6).forEach((beat, index) => {
        const start = Math.max(0, Math.min(durationFrames - 1, beat.startFrame));
        const room = durationFrames - start;
        if (room < Math.round(fps * 1.2)) return;
        const beatText = cleanLine(beat.label, 30) || (beats.length ? beats[index % beats.length] : emphasis);
        if (!beatText) return;
        motionGraphics.push(motion('highlight', {
          start,
          duration: Math.min(Math.max(beat.durationInFrames, Math.round(fps * 1.2)), room),
        }, {
          text: beatText,
          subtext: `POIN ${index + 1}`,
          accent: index % 2 === 1 ? secondAccent : slowAccent,
          // The copy column alternates with the headline column, so a run of points is not one stack.
          align: alignFor(index % 3 === 2 ? heroX : copyX),
          x: index % 3 === 2 ? heroX : copyX,
          y: beatLane(index),
          scale: 0.96,
          rotation: 0,
          easing: 'easeInOut',
          entrance: 'gentle',
        }));
      });
    } else {
      for (let index = 0; index < beatCount; index += 1) {
        if (beatGap < Math.round(fps * 3)) break;
        const start = titleFrames + index * beatGap;
        const room = durationFrames - start;
        if (room < Math.round(fps * 2.5)) break;
        const beat = beats.length ? beats[index % beats.length] : emphasis;
        if (!beat) break;
        motionGraphics.push(motion('highlight', { start, duration: Math.min(beatHold, room) }, {
          text: beat,
          subtext: `POIN ${index + 1}`,
          accent: index % 2 === 1 ? secondAccent : slowAccent,
          align: copyAlign,
          x: copyX,
          y: beatLane(index),
          scale: 0.96,
          rotation: 0,
          easing: 'easeInOut',
          entrance: 'gentle',
        }));
      }
    }

    // 4. Soft CTA on the last beat, never a shouted badge. It starts exactly at the reserved tail
    // used to space the point markers, so no marker can run into it.
    // The closing card keeps at least 2.5s on screen: when the spoken CTA lands in the last frames
    // (a long point list pushes it there), the card starts slightly early instead of disappearing.
    const minCtaFrames = Math.round(fps * 2.5);
    const ctaStart = Math.min(
      durationFrames - 1,
      Math.max(
        titleFrames + Math.round(fps),
        Math.min(
          planCta ? planCta.startFrame : durationFrames - ctaReserve,
          Math.max(titleFrames + Math.round(fps), durationFrames - minCtaFrames),
        ),
      ),
    );
    if (durationFrames - ctaStart >= Math.round(fps * 2.5)) {
      motionGraphics.push(motion('callout', { start: ctaStart, duration: durationFrames - ctaStart }, {
        // The brief's own CTA when it has one; otherwise a soft generic save line.
        text: cleanLine(narration?.cta || narration?.callout || beats[0] || hook, 28),
        subtext: narration?.cta ? undefined : 'SIMPAN UNTUK NANTI',
        accent: slowAccent,
        // The closing card sits opposite the mascot, never on top of it.
        direction: mascotSide === 'right' ? 'left' : 'right',
        align: copyAlign,
        x: copyX,
        y: spread(seed, 41, 30, 44),
        scale: 0.9,
        rotation: 0,
        entrance: 'gentle',
      }));
    }
  } else if (!suppressed && durationFrames >= 4) {
    // 1. Headline/hook, with a keyframed pop so the opening never just fades in. With a beat plan it
    // starts and ends on the spoken opener instead of a guessed 2.8s slot.
    const planTitleBeat = planOf('hook')[0] || planOf('context')[0];
    const titleTiming = planTitleBeat
      ? {
          start: Math.max(0, Math.min(durationFrames - 1, planTitleBeat.startFrame)),
          duration: Math.max(
            Math.round(fps * 1.2),
            Math.min(planTitleBeat.durationInFrames, durationFrames - planTitleBeat.startFrame),
          ),
        }
      : place(durationFrames, fps, 0, Math.min(2.8, Math.max(1.2, seconds * 0.9)));
    motionGraphics.push(motion(energetic ? 'hook' : 'title', titleTiming, {
      text: hook,
      subtext: energetic ? 'TONTON SAMPAI HABIS' : projectLabel,
      accent,
      align: heroAlign,
      x: heroX,
      y: headlineLane,
      scale: energetic ? 1.06 : 1,
      rotation: energetic ? pick([-3, -1.5, 2], seed, 1) : 0,
      keyframes: [
        { frame: 0, scale: energetic ? 0.72 : 0.88, rotation: energetic ? -5 : -1.5 },
        { frame: Math.max(2, Math.round(fps * 0.2)), scale: energetic ? 1.09 : 1.04 },
        { frame: Math.max(4, Math.round(fps * 0.42)), scale: 1, rotation: energetic ? 0 : 0 },
      ],
    }));

    // 3. Beat layers. With a story plan every layer is timed to the sentence it illustrates; without
    // one the seeded ~2.5s grid still covers the whole read. Text always comes from the brief's own
    // narration beats, never from preset/example copy.
    const points = (input.narration?.points || []).map((point) => cleanLine(point, 26)).filter(Boolean).slice(0, 3);
    const openerEnd = Math.max(1, titleTiming.start + titleTiming.duration);
    const fillFrames = Math.max(1, durationFrames - openerEnd);
    const beatFrames = Math.max(Math.round(fps * 2), Math.round(fps * (energetic ? 2.4 : 2.8)));
    const beatCount = Math.max(1, Math.ceil(fillFrames / beatFrames));
    const beatGap = Math.max(1, Math.floor(fillFrames / beatCount));
    const beatTexts = [calloutText, ...points, emphasis, hook].filter(Boolean);
    const presetFor = (kind: StoryBeatKind, index: number): MotionGraphicPreset => {
      if (kind === 'turn') return 'wipe';
      if (kind === 'cta' || kind === 'context') return 'callout';
      if (kind === 'recap' || kind === 'detail') return index % 2 ? 'kinetic' : 'highlight';
      const cycle: MotionGraphicPreset[] = energetic
        ? ['kinetic', 'callout', 'highlight', 'steps']
        : ['callout', 'highlight', 'kinetic', 'steps'];
      return cycle[index % cycle.length];
    };
    // Transition/connective beats carry no label; only the turn gets a label-less layer (the wipe).
    // The recap beat carries no label of its own, but it still needs a layer: without it a three-point
    // edit goes visually quiet for the last third of the read.
    const planSlots = planBeats.filter((beat) => beat.kind !== 'hook'
      && (beat.label || beat.kind === 'turn' || beat.kind === 'recap')
      && beat.startFrame >= openerEnd - Math.round(fps * 0.25)
      && beat.startFrame < durationFrames - 1);
    type BeatSlot = { start: number; duration: number; text: string; kind: StoryBeatKind; index: number };
    const slots: BeatSlot[] = planSlots.length >= 2
      ? planSlots.map((beat, index) => ({
          start: beat.startFrame,
          duration: Math.max(Math.round(fps * 0.8), Math.min(beat.durationInFrames, durationFrames - beat.startFrame)),
          text: cleanLine(beat.label, 26) || emphasis,
          kind: beat.kind,
          index,
        }))
      : Array.from({ length: beatCount }, (_, index) => ({
          start: openerEnd + index * beatGap,
          duration: Math.max(Math.round(fps * 0.8), Math.min(beatGap, durationFrames - (openerEnd + index * beatGap))),
          text: beatTexts.length ? beatTexts[index % beatTexts.length] : emphasis || hook,
          kind: 'point' as StoryBeatKind,
          index,
        }));
    for (const slot of slots) {
      if (slot.start >= durationFrames - 1) break;
      const { start, duration, index } = slot;
      let preset = presetFor(slot.kind, index);
      // The recap shows the numbered points together instead of repeating the last point's copy.
      if (slot.kind === 'recap' && points.length >= 2) preset = 'steps';
      if (preset === 'steps' && points.length < 2) preset = energetic ? 'kinetic' : 'highlight';
      if (preset === 'wipe') {
        motionGraphics.push(motion('wipe', { start, duration }, {
          accent: secondAccent,
          direction: pick<MotionGraphicDirection>(['right', 'left'], seed, index),
          x: 50,
          y: 50,
        }));
        continue;
      }
      const text = slot.text || (beatTexts.length ? beatTexts[index % beatTexts.length] : undefined);
      if (!text) continue;
      const lane = beatLane(index);
      // Alternate the copy between the headline column and the opposite side so beats do not stack.
      const slotX = index % 2 ? copyX : heroX;
      motionGraphics.push(motion(preset, { start, duration }, preset === 'callout'
        ? {
            text,
            subtext: energetic ? 'HIGHLIGHT' : 'POIN PENTING',
            accent: index % 2 ? accent : secondAccent,
            direction: pick<MotionGraphicDirection>(['right', 'down', 'left', 'up'], seed, index),
            align: copyAlign,
            x: copyX,
            y: midLane(index),
          }
        : {
            text: preset === 'steps' ? points.join(' | ') : text,
            subtext: !energetic && preset === 'highlight' ? `POIN ${(index % 3) + 1}` : undefined,
            accent: index % 2 ? secondAccent : accent,
            align: preset === 'steps' ? (heroAlign === 'center' ? 'left' : heroAlign) : alignFor(slotX),
            x: preset === 'steps' ? heroX : slotX,
            // Steps keep a mid band; other beats take their own seeded anchor.
            y: preset === 'steps' ? midLane(index) : lane,
            scale: preset === 'steps' ? 0.94 : 1,
            rotation: energetic ? pick([-1.5, 1.5], seed, index) : 0,
          }));
    }

    // 4. One wipe (plus a zoom on energetic cuts) breaks the scene into clear beats. A story plan
    // already places its own wipe on the turn beat, so this is the fallback only.
    if (!planSlots.length && seconds >= 4) {
      motionGraphics.push(motion('wipe', { start: Math.round(durationFrames * 0.5), duration: Math.max(2, Math.round(fps * 0.75)) }, {
        accent: energetic ? secondAccent : '#6366f1',
        direction: pick<MotionGraphicDirection>(['right', 'left'], seed, 2),
        x: 50,
        y: 50,
      }));
      if (energetic && seconds >= 6) {
        motionGraphics.push(motion('zoom', { start: Math.round(durationFrames * 0.84), duration: Math.max(2, Math.round(fps * 0.8)) }, {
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
    const uploaded = input.rawAssets.stickerUploaded === true;
    const stickerTiming = uploaded
      ? { start: Math.max(0, Math.round(durationFrames * 0.12)), duration: Math.min(Math.round(fps * 3.6), durationFrames) }
      : slow
      ? { start: Math.max(0, Math.round(durationFrames * 0.08)), duration: Math.min(Math.round(fps * 4), durationFrames) }
      : place(durationFrames, fps, 0.2, 2.6);
    motionGraphics.push(motion('sticker', stickerTiming, {
      src: input.rawAssets.sticker,
      // Always on the opposite side of the mascot, in its own seeded band.
      x: mascotSide === 'right' ? spread(seed, 51, 16, 26) : spread(seed, 51, 74, 84),
      y: spread(seed, 53, 28, 44),
      scale: uploaded ? 0.4 : slow ? 0.26 : 0.22,
      rotation: uploaded || slow ? 0 : pick([-6, 5], seed),
      opacity: uploaded ? 1 : slow ? 0.9 : 1,
      entrance: 'gentle',
    }));
  }

  // Cartoons are part of the product's default look: they stay on unless the brief explicitly asks
  // for no cartoon / no overlays, instead of depending on the word "kartun" in the brief.
  if (!slow && !noCartoon && !suppressed && seconds >= 2.5) {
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
    // The character anchors the frame for the whole read (not only the intro); only its speech bubble
    // is short, so comic beats later in the video still land on a visible character.
    const characterStart = Math.min(Math.round(fps * 0.8), Math.max(0, durationFrames - Math.round(fps * 3)));
    const characterDuration = Math.max(1, durationFrames - characterStart);
    cartoons.push(cartoon('character', { start: characterStart, duration: characterDuration }, {
      character,
      pose,
      expression,
      effect: energetic ? 'comic-lines' : 'sparkle',
      palette: cartoonPalette,
      text: speech,
      speechStartFrame: Math.round(fps * 0.5),
      speechEndFrame: Math.max(
        Math.round(fps * 0.5) + 1,
        Math.min(characterDuration - Math.round(fps * 0.4), Math.round(fps * 9)),
      ),
      x: mascotX,
      y: spread(seed, 57, 50, 60),
      scale: energetic ? 0.66 : 0.6,
      rotation: energetic ? pick([-3, 3], seed, 1) : 0,
    }));

    // Comic pops spread across the remaining runtime (one every ~1/3 of the scene), each with its
    // own lane/time, so the middle and the end never go static.
    const cartoonPoints = (input.narration?.points || []).map((point) => cleanLine(point, 24)).filter(Boolean).slice(0, 3);
    const popTexts = [calloutText, ...cartoonPoints, emphasis].filter(Boolean);
    const popCount = seconds >= 8 ? 3 : 2;
    // Comic pops ride the later spoken beats when a plan exists, so the bubble reacts to the line
    // being said instead of appearing on a fixed fraction of the runtime.
    const popBeats = planBeats
      .filter((beat) => (beat.kind === 'point' || beat.kind === 'detail') && beat.startSec > seconds * 0.3)
      .slice(0, popCount);
    for (let index = 0; index < popCount; index += 1) {
      const popBeat = popBeats[index];
      const start = popBeat
        ? Math.min(durationFrames - 2, popBeat.startFrame)
        : Math.min(durationFrames - 2, Math.round(durationFrames * (0.34 + (index * 0.5) / popCount)));
      const duration = popBeat
        ? Math.max(1, Math.min(popBeat.durationInFrames, durationFrames - start))
        : Math.max(1, Math.min(Math.round(fps * 2), durationFrames - start));
      if (duration < Math.round(fps * 0.8)) continue;
      const text = (popBeat && cleanLine(popBeat.label, 24)) || (popTexts.length ? popTexts[index % popTexts.length] : cleanLine(quotedText(input.prompt) || hook, 24));
      if (!text) continue;
      cartoons.push(cartoon('popup', { start, duration }, {
        text,
        subtext: cleanLine(narration?.emphasis || (energetic ? 'MOMEN SERU' : 'CATAT YA'), 24),
        effect: energetic ? 'burst' : 'sparkle',
        palette: energetic ? 'comic' : 'candy',
        x: copyX,
        y: midLane(index),
        scale: energetic ? 0.8 : 0.72,
        rotation: energetic ? -4 : 3,
      }));
    }

    const effectTiming = place(durationFrames, fps, energetic ? 0.8 : 0.74, 1.8);
    if (effectTiming.start < durationFrames - 2) {
      cartoons.push(cartoon('effect', effectTiming, {
        effect: energetic ? 'impact' : 'sparkle',
        palette: energetic ? 'neon' : 'candy',
        text: energetic ? cleanLine(narration?.emphasis || 'BOOM!', 18) : undefined,
        x: mascotX,
        y: spread(seed, 59, 38, 48),
        scale: energetic ? 1.1 : 1,
        rotation: energetic ? -6 : 0,
      }));
    }

    // A prop/mascot beat keeps longer scenes from repeating the same character composition.
    if (seconds >= 9) {
      cartoons.push(cartoon('prop', place(durationFrames, fps, 0.9, Math.min(2, seconds * 0.2)), {
        palette: cartoonPalette,
        x: mascotSide === 'right' ? spread(seed, 61, 18, 28) : spread(seed, 61, 72, 82),
        y: spread(seed, 63, 56, 66),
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
        x: mascotX,
        y: spread(seed, 67, 50, 60),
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
    const planTurn = planOf('turn')[0];
    const punchDuration = planTurn
      ? Math.max(1, Math.min(planTurn.durationInFrames, durationFrames))
      : Math.min(Math.round(fps * 3.6), durationFrames);
    const ctaReserveFrames = Math.max(
      Math.round(fps * 4.6),
      input.voiceEndFrame ? durationFrames - input.voiceEndFrame + Math.round(fps * 2.6) : 0,
    );
    const punchStart = planTurn
      ? Math.max(0, Math.min(durationFrames - punchDuration, planTurn.startFrame))
      : Math.max(0, Math.min(durationFrames - punchDuration, durationFrames - ctaReserveFrames - punchDuration));
    cartoons.push(cartoon('popup', { start: punchStart, duration: punchDuration }, {
      text: cleanLine(narration?.emphasis || hook, 22),
      subtext: cleanLine(narration?.callout || 'CATAT INI', 22),
      effect: slowSpec.cartoon.punchlineEffect,
      palette: 'comic',
      x: heroX,
      y: headlineLane,
      scale: 0.78,
      rotation: 0,
      entrance: 'gentle',
    }));
    cartoons.push(cartoon('effect', { start: punchStart, duration: punchDuration }, {
      effect: 'comic-lines',
      palette: 'candy',
      x: mascotX,
      y: spread(seed, 67, 50, 60) - 2,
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
          y: spread(seed, 71, 15, 22),
          scale: 0.86,
        }));
      }
    }
  }

  // Final pass: keep every text layer inside the safe zone and never let two text layers share a lane
  // at the same moment (that is what made stacked beats unreadable).
  return { motionGraphics: settleOverlayLayout(motionGraphics, fps), cartoons };
}

/* ------------------------------------------------------------------ */
/* Post-composition guards (applied to AI Director and local timelines) */
/* ------------------------------------------------------------------ */

/** Copy that is clearly written in a language other than the narration's. */
function foreignCopy(value: string | undefined, language: 'id' | 'en'): boolean {
  if (!value || !value.trim()) return false;
  const detected = detectScriptLanguage(value);
  return detected !== null && detected !== language;
}

export type LanguageGuardInput = {
  /** Spoken language of the voice over; `undefined` leaves every line untouched. */
  language?: 'id' | 'en';
  /** Narration-derived lines in that language, used to replace a foreign line. */
  copy?: string[];
};

/**
 * The narration decides the language of the frame.
 *
 * An English production brief (or an AI Director that followed it literally) could write English
 * cards over an Indonesian voice over, which is what made a render mix both languages. This pass
 * touches only lines that are clearly in the other language and swaps them for copy taken from the
 * narration; lines already in the spoken language, brand names and numbers are kept as written.
 */
export function enforceOverlayLanguage(
  clips: { motionGraphics: MotionGraphicClip[]; cartoons: CartoonClip[] },
  input: LanguageGuardInput,
): { motionGraphics: MotionGraphicClip[]; cartoons: CartoonClip[] } {
  const language = input.language;
  if (!language) return clips;
  const pool = [...new Set((input.copy || []).map((line) => cleanLine(line, 42)).filter(Boolean))];
  let cursor = 0;
  const next = () => (pool.length ? pool[cursor++ % pool.length] : undefined);
  const fix = <T extends { text?: string; subtext?: string }>(clip: T): T => {
    let out = clip;
    if (foreignCopy(out.text, language)) {
      const replacement = next();
      if (replacement) out = { ...out, text: replacement };
    }
    if (foreignCopy(out.subtext, language)) {
      const replacement = next();
      out = { ...out, subtext: replacement || '' };
    }
    return out;
  };
  return {
    motionGraphics: clips.motionGraphics.map(fix),
    cartoons: clips.cartoons.map(fix),
  };
}

/** Vertical columns a text beat may hug when its anchor matches the previous card. */
const COMPOSITION_COLUMNS = [26, 34, 42, 50, 58, 66, 74];

/**
 * Break a repeated anchor, not just a repeated preset.
 *
 * A timeline (especially one written by the AI Director) can place every card on the same centre
 * column and lane; `settleOverlayLayout` only fixes real collisions, so the run still read as one
 * banner repeated down the frame. When a text beat sits within a few percent of the previous beat's
 * anchor, this pass moves it to another seeded column and lane and re-aligns the copy to that column.
 */
export function diversifyOverlayComposition(clips: MotionGraphicClip[], fps: number): MotionGraphicClip[] {
  const movable = new Set<MotionGraphicPreset>(['title', 'hook', 'callout', 'kinetic', 'highlight']);
  const safeFps = fps > 0 ? fps : 30;
  const sorted = [...clips].sort((a, b) => a.startFrame - b.startFrame);
  const shifted = new Map<string, MotionGraphicClip>();
  let previous: MotionGraphicClip | undefined;
  for (const clip of sorted) {
    if (!movable.has(clip.preset)) {
      previous = undefined;
      continue;
    }
    if (previous && Math.abs(clip.x - previous.x) < 6 && Math.abs(clip.y - previous.y) < 6) {
      const seed = seedFrom(`${clip.id}|${clip.text || ''}|${Math.round(clip.startFrame)}`);
      const candidates = COMPOSITION_COLUMNS.filter((x) => Math.abs(x - previous!.x) >= 14);
      const x = candidates[seed % Math.max(1, candidates.length)] ?? clip.x;
      const y = Math.round(Math.min(SAFE_BOTTOM, Math.max(SAFE_TOP, clip.y + (seed % 2 ? 7 : -7))) * 10) / 10;
      const moved: MotionGraphicClip = { ...clip, x, y, align: alignFor(x) };
      shifted.set(clip.id, moved);
      previous = moved;
      continue;
    }
    previous = clip;
  }
  if (!shifted.size) return clips;
  // Keep the clip's screen time; only its composition moved. The layout pass still resolves clashes.
  return clips.map((clip) => shifted.get(clip.id) ?? clip).sort((a, b) => a.startFrame - b.startFrame);
}

/** Presets that render free copy, so a repeated card can change shape without changing its text. */
const TEXT_STYLE_CYCLE: MotionGraphicPreset[] = ['title', 'highlight', 'kinetic'];

/**
 * Break a run of identical text cards. A timeline that lays the same preset on every beat reads as
 * one template repeated down the frame; after two identical cards in a row the next one is rotated
 * onto another copy preset (same text, same timing, different composition).
 */
export function diversifyTextPresets(clips: MotionGraphicClip[]): MotionGraphicClip[] {
  const sorted = [...clips].sort((a, b) => a.startFrame - b.startFrame);
  const override = new Map<string, MotionGraphicPreset>();
  let previous: MotionGraphicPreset | undefined;
  let run = 0;
  for (const clip of sorted) {
    if (!TEXT_STYLE_CYCLE.includes(clip.preset)) {
      previous = undefined;
      run = 0;
      continue;
    }
    run = clip.preset === previous ? run + 1 : 1;
    previous = clip.preset;
    if (run > 2) {
      const index = TEXT_STYLE_CYCLE.indexOf(clip.preset);
      override.set(clip.id, TEXT_STYLE_CYCLE[(index + run - 1) % TEXT_STYLE_CYCLE.length]);
    }
  }
  if (!override.size) return clips;
  return clips.map((clip) => (override.has(clip.id) ? { ...clip, preset: override.get(clip.id)! } : clip));
}

export type CartoonStageInput = {
  prompt: string;
  variant: 'opsi-1' | 'opsi-2';
  fps: number;
  durationFrames: number;
  /** Frame where the narration ends; the cast never runs past the read into a long silent tail. */
  voiceEndFrame?: number;
  /** Narration copy for the speech bubble and the comic popups. */
  narration?: NonNullable<LocalOverlayInput['narration']>;
  /** Spoken beats, so a comic popup lands on the line it reacts to. */
  beatPlan?: StoryBeatTiming[];
  /** Text layers already composed, so the cast is staged opposite the copy. */
  motionGraphics?: MotionGraphicClip[];
};

/** First vertical anchor with no text layer on screen at that moment. */
function freeTextLane(
  clips: MotionGraphicClip[],
  start: number,
  duration: number,
  candidates: number[],
): number | undefined {
  const end = start + duration;
  const blockers = clips.filter((clip) => TEXT_LAYER_PRESETS.has(clip.preset)
    && clip.startFrame < end
    && start < clip.startFrame + clip.durationInFrames);
  return candidates.find((y) => blockers.every((clip) => Math.abs(clip.y - y) >= 11));
}

/**
 * Guarantee the cartoon cast actually exists in the rendered composition.
 *
 * The local builder stages cartoons, but an AI Director timeline replaces it — and an edit that only
 * added text cards has no cartoon layer at all, so the render came out as text over a backdrop even
 * when the brief asked for an animated character. This pass keeps whatever the agent composed and
 * only fills what is missing: a character on screen for the read (on the side with less copy), one
 * comic popup on a spoken beat, and one comic effect for longer scenes. The brief can still ask for
 * `tanpa kartun` / `no cartoon`, which leaves the track untouched.
 */
export function stageCartoonCast(cartoons: CartoonClip[], input: CartoonStageInput): CartoonClip[] {
  const fps = input.fps > 0 ? input.fps : 30;
  const duration = Math.max(1, Math.round(input.durationFrames));
  const seconds = duration / fps;
  const context = input.prompt.toLowerCase();
  if (briefRejectsCartoons(context)) return cartoons;
  if (/\btanpa overlay|no motion graphics?|tanpa motion\b/.test(context)) return cartoons;
  if (duration < Math.round(fps * 2.5)) return cartoons;

  const cast = [...cartoons];
  const texts = input.motionGraphics || [];
  const seed = seedFrom(`${input.prompt}|${input.variant}|cartoon-cast`);
  const energetic = input.variant === 'opsi-2';
  const narration = input.narration;
  const characterClips = cast.filter((clip) => clip.preset === 'character');
  const characterFrames = characterClips.reduce(
    (total, clip) => total + Math.max(0, Math.min(clip.durationInFrames, duration - clip.startFrame)),
    0,
  );

  // The copy already on the frame decides the side: the character takes the emptier column.
  const textXs = texts.filter((clip) => TEXT_LAYER_PRESETS.has(clip.preset)).map((clip) => clip.x);
  const leftLoad = textXs.filter((x) => x < 52).length;
  const rightLoad = textXs.filter((x) => x > 48).length;
  const mascotSide: 'left' | 'right' = leftLoad === rightLoad
    ? (noise(seed, 5) > 0.5 ? 'right' : 'left')
    : leftLoad > rightLoad ? 'right' : 'left';
  const mascotX = mascotSide === 'right' ? spread(seed, 7, 72, 82) : spread(seed, 7, 18, 28);
  const copyX = mascotSide === 'right' ? spread(seed, 23, 24, 38) : spread(seed, 23, 62, 76);

  // A character only in the intro leaves the rest of the read as bare text; stage the uncovered
  // tail as well instead of accepting a partial cast.
  const lastCharacterEnd = characterClips.reduce((end, clip) => Math.max(end, clip.startFrame + clip.durationInFrames), 0);
  const castStart = characterFrames > 0
    ? Math.min(duration - Math.round(fps * 2), lastCharacterEnd)
    : Math.max(0, Math.min(Math.round(fps * 0.6), duration - Math.round(fps * 2.5)));
  const castFrames = duration - castStart;
  if (castFrames >= Math.round(fps * 2) && characterFrames < Math.round(duration * 0.85)) {
    const character = energetic
      ? pick<CartoonCharacter>(['zap', 'luna'], seed)
      : pick<CartoonCharacter>(['milo', 'luna'], seed, 1);
    const pose = energetic
      ? pick<CartoonPose>(['celebrate', 'point', 'jump'], seed, 1)
      : pick<CartoonPose>(['wave', 'point', 'idle'], seed, 2);
    const expression = energetic
      ? pick<CartoonExpression>(['excited', 'surprised'], seed, 2)
      : pick<CartoonExpression>(['happy', 'wink', 'thinking'], seed, 3);
    const palette = energetic
      ? pick<CartoonPalette>(['neon', 'comic'], seed)
      : pick<CartoonPalette>(['candy', 'sunset'], seed, 1);
    const speech = cleanLine(narration?.hook || narration?.points?.[0] || narration?.callout || '', 36);
    const speechStart = Math.round(fps * 0.5);
    const speechEnd = Math.max(
      speechStart + 1,
      Math.min(castFrames - Math.round(fps * 0.4), Math.round(fps * 8)),
    );
    cast.push(cartoon('character', { start: castStart, duration: castFrames }, {
      character,
      pose,
      expression,
      effect: energetic ? 'comic-lines' : 'sparkle',
      palette,
      ...(speech ? { text: speech, speechStartFrame: speechStart, speechEndFrame: speechEnd } : {}),
      x: mascotX,
      // Below the headline band and always above the caption/UI band.
      y: spread(seed, 57, 52, 60),
      scale: energetic ? 0.66 : 0.6,
      rotation: energetic ? pick([-3, 3], seed, 1) : 0,
      easing: 'spring',
    }));
  }

  const hasPopup = cast.some((clip) => clip.preset === 'popup' && (clip.text || '').trim());
  if (!hasPopup && seconds >= 6) {
    const popBeats = (input.beatPlan || []).filter((beat) => (beat.kind === 'point' || beat.kind === 'detail' || beat.kind === 'turn')
      && beat.startSec > seconds * 0.28
      && beat.startFrame < duration - Math.round(fps * 1.2));
    const beat = popBeats[0];
    const popStart = beat ? beat.startFrame : Math.min(duration - 2, Math.round(duration * 0.55));
    const popFrames = Math.max(
      Math.round(fps * 1.2),
      Math.min(beat ? beat.durationInFrames : Math.round(fps * 2.4), duration - popStart),
    );
    const lane = freeTextLane(texts, popStart, popFrames, [26, 32, 38, 46, 22, 54, 16, 64]);
    const text = cleanLine(
      (beat && beat.label) || narration?.points?.[0] || narration?.emphasis || narration?.callout || '',
      24,
    );
    // Never repeat the bubble line as its own sub-label.
    const sub = cleanLine(narration?.callout || narration?.emphasis || '', 20);
    if (lane !== undefined && text) {
      cast.push(cartoon('popup', { start: popStart, duration: popFrames }, {
        text,
        ...(sub && sub.toLowerCase() !== text.toLowerCase() ? { subtext: sub } : {}),
        effect: energetic ? 'burst' : 'sparkle',
        palette: energetic ? 'comic' : 'candy',
        x: copyX,
        y: lane,
        scale: energetic ? 0.8 : 0.72,
        rotation: energetic ? -4 : 3,
      }));
    }
  }

  const hasEffect = cast.some((clip) => clip.preset === 'effect' || clip.preset === 'prop');
  if (!hasEffect && seconds >= 8) {
    const hold = Math.max(1, Math.min(Math.round(fps * 1.8), duration - Math.round(fps * 1.5)));
    const start = Math.max(0, Math.min(
      duration - hold,
      input.voiceEndFrame ? input.voiceEndFrame - hold : Math.round(duration * 0.72),
    ));
    const line = cleanLine(narration?.emphasis || narration?.callout || '', 18);
    cast.push(cartoon('effect', { start, duration: hold }, {
      effect: energetic ? 'impact' : 'sparkle',
      palette: energetic ? 'neon' : 'candy',
      ...(energetic && line ? { text: line } : {}),
      // Comic reaction behind the character, never on the copy column the cast stepped away from.
      x: mascotX,
      y: spread(seed, 61, 42, 48),
      scale: energetic ? 1.05 : 0.9,
      rotation: energetic ? -6 : 0,
    }));
  }

  return cast.sort((a, b) => a.startFrame - b.startFrame);
}

/* ------------------------------------------------------------------ */
/* Cartoon performance choreography                                    */
/* ------------------------------------------------------------------ */

/** Distinct poses a body can hit; the roster is ordered so neighbouring picks never repeat. */
const PERFORMANCE_POSES: CartoonPose[] = ['wave', 'point', 'jump', 'celebrate', 'run', 'idle', 'point', 'wave'];
const PERFORMANCE_EXPRESSIONS: CartoonExpression[] = ['happy', 'excited', 'wink', 'thinking', 'surprised'];

export type CartoonChoreographyInput = {
  fps: number;
  durationFrames: number;
  prompt?: string;
  variant: 'opsi-1' | 'opsi-2';
  /** Spoken beats: the character changes pose on the line, not on a fixed grid. */
  beatPlan?: StoryBeatTiming[];
};

/**
 * Turn one long character clip into a per-beat performance.
 *
 * Both the local builder and the AI Director used to place a single `character` clip that held one
 * pose at one x/y for the entire read — the render showed the same drawing parked in the middle of a
 * plain backdrop from start to finish. This pass splits that clip on the narrated beats (or an even
 * cadence when there is no beat plan), and gives every segment its own pose, expression, side, lane,
 * scale and in-segment travel. The character keeps its identity and palette; only its performance
 * changes, so the edit reads as an animated cast instead of a static sticker.
 */
export function choreographCartoonCast(cartoons: CartoonClip[], input: CartoonChoreographyInput): CartoonClip[] {
  const fps = input.fps > 0 ? input.fps : 30;
  const context = (input.prompt || '').toLowerCase();
  if (/\btanpa kartun|no cartoons?|without cartoons?\b/.test(context)) return cartoons;
  const minSegment = Math.round(fps * 1.6);
  const seed = seedFrom(`${input.prompt || ''}|${input.variant}|cartoon-beats`);
  const beats = [...(input.beatPlan || [])]
    .filter((beat) => beat.durationInFrames > 0)
    .sort((a, b) => a.startFrame - b.startFrame);

  const out: CartoonClip[] = [];
  for (const clip of cartoons) {
    // Only the built-in character can change pose; a sprite/PNG keeps its own drawn performance.
    if (clip.preset !== 'character' || clip.src) {
      out.push(clip);
      continue;
    }
    const end = clip.startFrame + clip.durationInFrames;
    if (clip.durationInFrames < Math.round(fps * 5)) {
      out.push(clip);
      continue;
    }

    // Cut points follow the spoken beats inside the clip; when the narration has none, an even
    // 3-4s cadence still gives the character somewhere to go.
    const cuts: number[] = [];
    for (const beat of beats) {
      if (beat.startFrame <= clip.startFrame + minSegment) continue;
      if (beat.startFrame >= end - minSegment) continue;
      if (cuts.length && beat.startFrame - cuts[cuts.length - 1] < minSegment) continue;
      if (cuts.length >= 4) break;
      cuts.push(beat.startFrame);
    }
    if (!cuts.length) {
      const count = Math.max(2, Math.min(5, Math.round(clip.durationInFrames / fps / 3.6)));
      for (let index = 1; index < count; index += 1) {
        const at = clip.startFrame + Math.round((clip.durationInFrames * index) / count);
        if (at - (cuts[cuts.length - 1] ?? clip.startFrame) >= minSegment && end - at >= minSegment) cuts.push(at);
      }
    }
    if (!cuts.length) {
      out.push(clip);
      continue;
    }

    const side: 'left' | 'center' | 'right' = clip.x >= 55 ? 'right' : clip.x <= 45 ? 'left' : 'center';
    const edges = [clip.startFrame, ...cuts, end];
    let previousPose = clip.pose;
    for (let index = 0; index < edges.length - 1; index += 1) {
      const start = edges[index];
      const frames = edges[index + 1] - start;
      if (frames < Math.round(fps * 0.8)) continue;
      const swing = index % 2 === 0 ? 1 : -1;
      const posePool = PERFORMANCE_POSES.filter((pose) => pose !== previousPose);
      const pose = posePool[Math.abs(seed + index * 5) % posePool.length] || 'idle';
      previousPose = pose;
      const expression = PERFORMANCE_EXPRESSIONS[Math.abs(seed + index * 7) % PERFORMANCE_EXPRESSIONS.length];
      // The character stays in its own column but walks/sways within it, so it never freezes in one
      // spot; the y lane also wanders a few percent around the original anchor.
      const rawX = clip.x + swing * (6 + noise(seed, index * 3 + 1) * 7);
      const x = side === 'right' ? Math.min(88, Math.max(58, rawX))
        : side === 'left' ? Math.max(12, Math.min(42, rawX))
          : Math.min(76, Math.max(24, rawX));
      const y = Math.round(Math.min(64, Math.max(46, clip.y + swing * (2 + noise(seed, index * 3 + 2) * 5))) * 10) / 10;
      const scale = Math.round(clip.scale * (0.95 + noise(seed, index * 3 + 3) * 0.12) * 100) / 100;
      const first = index === 0;
      out.push({
        ...clip,
        id: first ? clip.id : randomUUID(),
        startFrame: start,
        durationInFrames: frames,
        pose,
        expression,
        x,
        y,
        scale,
        rotation: swing * Math.round((2 + noise(seed, index * 3 + 4) * 3) * 10) / 10,
        // A matching in-segment travel plus the pose change: the body moves across the beat instead
        // of holding a single frame until the next cut.
        keyframes: [
          { frame: 0, x: x - swing * 2.5, y, scale },
          { frame: Math.max(1, frames - 1), x: x + swing * 2.5, y: Math.round((y + swing * 1.5) * 10) / 10, scale },
        ],
        entrance: first ? clip.entrance : (swing > 0 ? 'auto' : 'gentle'),
        // Only the opening segment speaks; later segments perform the pose/expression alone so the
        // frame is not covered by a speech bubble for the whole read.
        ...(first
          ? {
              ...(clip.text ? { text: clip.text } : {}),
              ...(clip.subtext ? { subtext: clip.subtext } : {}),
              speechStartFrame: Math.min(clip.speechStartFrame ?? Math.round(fps * 0.4), Math.max(1, frames - 2)),
              speechEndFrame: Math.max(
                1,
                Math.min(clip.speechEndFrame ?? Math.round(fps * 5), Math.max(1, frames - Math.round(fps * 0.3))),
              ),
            }
          : { text: undefined, subtext: undefined, speechStartFrame: undefined, speechEndFrame: undefined }),
      });
    }
  }
  return out.sort((a, b) => a.startFrame - b.startFrame);
}

export type OpeningHookInput = {
  fps: number;
  durationFrames: number;
  /** Copy from the brief / voice-over beats. Never invented by this helper. */
  text?: string;
  subtext?: string;
  accent?: string;
  variant: 'opsi-1' | 'opsi-2';
  /** Used only when no brief copy is available (project name). */
  fallbackText?: string;
  /** Frames the opener should hold; defaults to ~2.2s and is capped at 3.4s. */
  holdFrames?: number;
};

/**
 * Guarantee a visible opening without imposing a card style. Both options — the local builder and an
 * AI Director timeline — must have something on screen in the first frames, otherwise the 0–2s window
 * reads as an empty frame. When the timeline already opens with any layer, only a fully transparent
 * first keyframe is lifted; when it does not, one seeded layer is inserted (preset, side, alignment,
 * scale and tilt all follow the variant and the brief, not a fixed title card at y 22).
 */
export function withOpeningHook(clips: MotionGraphicClip[], input: OpeningHookInput): MotionGraphicClip[] {
  const fps = input.fps > 0 ? input.fps : 30;
  const durationFrames = Math.max(1, Math.round(input.durationFrames));
  // Any layer already covering the opening frame is enough: a wipe, sticker or plate opens the scene
  // just as well as a text card, so no identical title is forced on top of it.
  const opening = clips.filter((clip) => clip.startFrame <= Math.round(fps * 0.12)
    && clip.startFrame + clip.durationInFrames >= Math.round(fps * 0.7));

  if (opening.length) {
    return clips.map((clip) => {
      if (!opening.includes(clip) || !TEXT_LAYER_PRESETS.has(clip.preset)) return clip;
      // A beat-locked opener that starts a few frames late is pulled to frame 0, so the very first
      // frame already carries the hook (thumbnail, autoplay still, first beat).
      const lifted = clip.startFrame > 0 && clip.startFrame <= Math.round(fps * 0.25)
        ? { ...clip, startFrame: 0, durationInFrames: clip.durationInFrames + clip.startFrame }
        : clip;
      const first = lifted.keyframes?.[0];
      if (!first || typeof first.opacity !== 'number' || first.opacity >= 0.4) return lifted;
      return { ...lifted, keyframes: [{ ...first, opacity: 0.6 }, ...(lifted.keyframes || []).slice(1)] };
    });
  }

  const text = cleanLine(input.text || input.fallbackText || '', 42);
  if (!text) return clips;
  const energetic = input.variant === 'opsi-2';
  const hold = Math.min(
    durationFrames,
    Math.max(Math.round(fps * 1.4), Math.min(input.holdFrames ?? Math.round(fps * 2.2), Math.round(fps * 3.4))),
  );
  // Seeded so a fallback opener is not the same card every time: hook vs. title, which side of the
  // frame, left/right/centre alignment, scale and tilt all vary with the brief's own text.
  const seed = seedFrom(`${text}|${input.variant}|${durationFrames}`);
  const x = pick([34, 42, 50, 58, 66], seed);
  const y = spread(seed, 2, 18, 30);
  return [
    motion(energetic || seed % 3 === 0 ? 'hook' : 'title', { start: 0, duration: hold }, {
      text,
      ...(input.subtext ? { subtext: cleanLine(input.subtext, 28) } : {}),
      ...(input.accent ? { accent: input.accent } : {}),
      align: alignFor(x),
      x,
      y,
      scale: energetic ? spread(seed, 4, 1.02, 1.12) : spread(seed, 4, 0.94, 1.04),
      rotation: energetic ? pick([-3, -1.5, 2], seed, 1) : pick([-1, 0, 1], seed, 2),
      keyframes: [
        { frame: 0, scale: 0.9, opacity: 0.62 },
        { frame: Math.max(2, Math.round(fps * 0.18)), scale: energetic ? 1.07 : 1.02, opacity: 1 },
        { frame: Math.max(4, Math.round(fps * 0.36)), scale: 1, opacity: 1 },
      ],
    }),
    ...clips,
  ];
}

/**
 * Layout guard for every option, including AI Director timelines: text layers stay above y 14 and
 * below y 72, and two text layers in the same lane never overlap. A collision is resolved by moving
 * to a free lane, then by releasing the later layer once the blocker ends. A layer is never dropped,
 * because dropping the last clip could shorten the composition under the narration.
 */
export function settleOverlayLayout(clips: MotionGraphicClip[], fps: number): MotionGraphicClip[] {
  const safeFps = fps > 0 ? fps : 30;
  const minVisible = Math.max(2, Math.round(safeFps * 0.5));
  const settled: MotionGraphicClip[] = [];
  const overlaps = (a: MotionGraphicClip, b: MotionGraphicClip) =>
    a.startFrame < b.startFrame + b.durationInFrames - 1 && b.startFrame < a.startFrame + a.durationInFrames - 1;
  const clashes = (y: number, candidate: MotionGraphicClip) => settled.some((other) =>
    TEXT_LAYER_PRESETS.has(other.preset) && Math.abs(other.y - y) < 9 && overlaps(other, candidate));
  const inBand = (y: number) => Math.round(Math.min(SAFE_BOTTOM, Math.max(SAFE_TOP, y)) * 10) / 10;

  for (const source of [...clips].sort((a, b) => a.startFrame - b.startFrame || a.y - b.y)) {
    if (!TEXT_LAYER_PRESETS.has(source.preset)) {
      settled.push(source);
      continue;
    }
    let clip: MotionGraphicClip = { ...source, y: inBand(source.y) };
    if (clashes(clip.y, clip)) {
      // A collision only nudges the layer: it keeps its own composed position whenever that is free,
      // and steps aside by the smallest offset that clears the other beat (no fixed lane table).
      const free = [8, -8, 13, -13, 18, -18, 24, -24]
        .map((offset) => inBand(clip.y + offset))
        .find((candidate) => !clashes(candidate, clip));
      if (free !== undefined) {
        clip.y = free;
      } else {
        const blockers = settled.filter((other) => TEXT_LAYER_PRESETS.has(other.preset) && overlaps(other, clip));
        const release = Math.max(...blockers.map((other) => other.startFrame + other.durationInFrames)) + 2;
        const remaining = clip.startFrame + clip.durationInFrames - release;
        if (remaining >= minVisible) {
          clip = { ...clip, startFrame: release, durationInFrames: remaining };
        } else if (blockers.length) {
          // Last resort: the room with the most free vertical space, never a snapped template lane.
          const choices = [SAFE_TOP, 24, 32, 40, 48, 56, 64, SAFE_BOTTOM];
          clip.y = choices.reduce((best, candidate) => {
            const cost = blockers.reduce((sum, other) => sum + Math.max(0, 9 - Math.abs(other.y - candidate)), 0);
            const bestCost = blockers.reduce((sum, other) => sum + Math.max(0, 9 - Math.abs(other.y - best)), 0);
            return cost < bestCost ? candidate : best;
          }, clip.y);
        }
      }
    }
    settled.push(clip);
  }
  return settled.sort((a, b) => a.startFrame - b.startFrame);
}

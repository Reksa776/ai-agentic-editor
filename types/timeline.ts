export type CaptionStyle = 'hormozi' | 'minimal' | 'cinematic';

export interface VideoClip { id: string; src: string; startFrame: number; durationInFrames: number; trimStartFrame: number; trimEndFrame: number; scale: number; speed?: number; }
export interface BrollClip { id: string; src: string; startFrame: number; durationInFrames: number; opacity: number; /** `hyperframes`: a rendered HyperFrames shot with its own camera, played as-is. */ source?: 'hyperframes'; }
export interface CaptionClip { id: string; text: string; startFrame: number; durationInFrames: number; style: CaptionStyle; }
export interface AudioClip { id: string; src: string; startFrame: number; durationInFrames: number; volume: number; kind?: 'music'|'sfx'|'voiceover'; }

export type EasingName = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'spring';
/** `gentle` swaps the snappy cut entrance for a slow fade/rise (slow long-take style). */
export type OverlayEntrance = 'auto' | 'gentle';

export interface OverlayKeyframe {
  /** Offset in frames from the clip start. */
  frame: number;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
}

/** Shared transform + animation properties used by every overlay clip. */
export interface OverlayTransform {
  /** Horizontal centre as a percentage of the composition width (50 = centre). */
  x: number;
  /** Vertical centre as a percentage of the composition height (50 = centre). */
  y: number;
  scale: number;
  /** Rotation in degrees. */
  rotation: number;
  /** 0..1 */
  opacity: number;
  easing: EasingName;
  /** Optional property keyframes relative to the clip start. */
  keyframes?: OverlayKeyframe[];
  /** Animation pacing multiplier (1 = normal). */
  speed?: number;
  /** Entrance choreography override; `gentle` is a slow clean reveal without a spin. */
  entrance?: OverlayEntrance;
}

/** `image` = full-frame still from the raw asset library; `sticker` = positioned transparent SVG/PNG. */
export const MOTION_GRAPHIC_PRESETS = ['title', 'hook', 'callout', 'kinetic', 'progress', 'highlight', 'steps', 'wipe', 'zoom', 'image', 'sticker', 'scene'] as const;

/**
 * `scene` = full-frame painted environment (remotion/scene/Landscape.tsx): the place, the sky, the
 * weather and an optional silhouette subject, drawn offline so a story brief gets its own world
 * instead of a generic gradient plate.
 */
export const SCENE_SETTINGS = ['castle', 'mountains', 'forest', 'city', 'village', 'sea', 'desert', 'cave', 'sky', 'battlefield', 'interior', 'space', 'ruins', 'field'] as const;
export type SceneSetting = (typeof SCENE_SETTINGS)[number];
export const SCENE_MOODS = ['dawn', 'day', 'sunset', 'night', 'storm', 'blood', 'mist', 'golden'] as const;
export type SceneMood = (typeof SCENE_MOODS)[number];
export const SCENE_WEATHERS = ['none', 'rain', 'snow', 'embers', 'fog', 'lightning', 'stars', 'ash', 'fireflies'] as const;
export type SceneWeather = (typeof SCENE_WEATHERS)[number];
export const SCENE_SUBJECTS = ['none', 'knight', 'dragon', 'army', 'crowd', 'figure', 'birds', 'ship', 'king', 'horse-rider', 'tree'] as const;
export type SceneSubject = (typeof SCENE_SUBJECTS)[number];
export type MotionGraphicPreset = (typeof MOTION_GRAPHIC_PRESETS)[number];
export type MotionGraphicAlign = 'left' | 'center' | 'right';
export type MotionGraphicDirection = 'left' | 'right' | 'up' | 'down';

export interface MotionGraphicClip extends OverlayTransform {
  id: string;
  kind: 'motion-graphic';
  startFrame: number;
  durationInFrames: number;
  preset: MotionGraphicPreset;
  text?: string;
  subtext?: string;
  /** Accent/shape colour (hex). */
  accent?: string;
  textColor?: string;
  align?: MotionGraphicAlign;
  direction?: MotionGraphicDirection;
  /** 0..1 target for progress-style presets. */
  progress?: number;
  /** Optional custom transparent PNG/SVG layer in the project `assets/` folder. */
  src?: string;
  /** `scene` preset: where, when and what stands in the painted environment. */
  setting?: SceneSetting;
  mood?: SceneMood;
  weather?: SceneWeather;
  subject?: SceneSubject;
}

export const CARTOON_PRESETS = ['character', 'prop', 'effect', 'popup'] as const;
export type CartoonPreset = (typeof CARTOON_PRESETS)[number];
export const CARTOON_POSES = ['idle', 'wave', 'point', 'run', 'jump', 'celebrate'] as const;
export type CartoonPose = (typeof CARTOON_POSES)[number];
export const CARTOON_EXPRESSIONS = ['happy', 'excited', 'surprised', 'thinking', 'wink'] as const;
export type CartoonExpression = (typeof CARTOON_EXPRESSIONS)[number];
export const CARTOON_CHARACTERS = ['milo', 'luna', 'zap'] as const;
export type CartoonCharacter = (typeof CARTOON_CHARACTERS)[number];
export const CARTOON_EFFECTS = ['none', 'comic-lines', 'burst', 'sparkle', 'impact'] as const;
export type CartoonEffect = (typeof CARTOON_EFFECTS)[number];
export const CARTOON_PALETTES = ['sunset', 'neon', 'candy', 'comic'] as const;
export type CartoonPalette = (typeof CARTOON_PALETTES)[number];

export interface SpriteMeta { columns: number; rows: number; fps?: number; }

export interface CartoonClip extends OverlayTransform {
  id: string;
  kind: 'cartoon';
  startFrame: number;
  durationInFrames: number;
  preset: CartoonPreset;
  character?: CartoonCharacter;
  pose?: CartoonPose;
  expression?: CartoonExpression;
  effect?: CartoonEffect;
  palette?: CartoonPalette;
  text?: string;
  subtext?: string;
  /** Optional transparent PNG/SVG/sprite layer in the project `assets/` folder. */
  src?: string;
  sprite?: SpriteMeta;
  /** Speech/emphasis timing relative to the clip start (frames). */
  speechStartFrame?: number;
  speechEndFrame?: number;
}

/**
 * Procedural scene backdrop for footage-free scenes (and for the gaps between footage clips).
 *
 * The palette and drawing motif are derived from the brief's topic (`lib/scene.ts`) and rendered by
 * `remotion/scene/SceneBackdrop.tsx` with slow parallax, so a vertical edit never opens on a flat,
 * static gradient. Only hex colours and known motifs are stored, so an old/hand-edited timeline can
 * never make the renderer throw.
 */
export const SCENE_MOTIFS = ['tech', 'money', 'health', 'fitness', 'food', 'travel', 'education', 'creative', 'business', 'default'] as const;
export type SceneMotif = (typeof SCENE_MOTIFS)[number];

export type SceneSpec = {
  motif: SceneMotif;
  /** Vertical background gradient, top → bottom. */
  bg: [string, string];
  /** Two glow colours for the drifting parallax orbs. */
  glow: [string, string];
  /** Accent used by the motif drawing and the light sweep. */
  accent: string;
  /** 0..1 variation seed: orb placement, drift phase and motif offset. */
  seed: number;
};

export type TimelineTracks = {
  video: VideoClip[];
  broll: BrollClip[];
  captions: CaptionClip[];
  audio: AudioClip[];
  motionGraphics: MotionGraphicClip[];
  cartoons: CartoonClip[];
};

export type TimelineTrackName = keyof TimelineTracks;

export interface Timeline {
  projectId: string;
  name: string;
  fps: number;
  width: number;
  height: number;
  paths: { linuxRoot: string; clientRoot: string };
  tracks: TimelineTracks;
  /** Animated, topic-derived backdrop. Missing on older timelines (renderer falls back). */
  scene?: SceneSpec;
  updatedAt?: string;
}

export interface TranscriptWord { word: string; start: number; end: number; }
export interface Transcript { words: TranscriptWord[]; fullText?: string; language?: string; sttProvider?: string; }

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);
const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
  (typeof value === 'string' && (values as readonly string[]).includes(value) ? value as T : fallback);

function normalizeKeyframes(value: unknown): OverlayKeyframe[] | undefined {
  const frames = asArray(value)
    .filter(isRecord)
    .map((keyframe) => {
      const normalized: OverlayKeyframe = { frame: Math.max(0, Math.round(finite(keyframe.frame, 0))) };
      for (const property of ['x', 'y', 'scale', 'rotation', 'opacity'] as const) {
        if (typeof keyframe[property] === 'number' && Number.isFinite(keyframe[property])) normalized[property] = keyframe[property];
      }
      return normalized;
    })
    .sort((a, b) => a.frame - b.frame);
  return frames.length ? frames : undefined;
}

function normalizeTransform(raw: Record<string, unknown>): OverlayTransform {
  const keyframes = normalizeKeyframes(raw.keyframes);
  return {
    x: clamp(finite(raw.x, 50), -200, 300),
    y: clamp(finite(raw.y, 50), -200, 300),
    scale: clamp(finite(raw.scale, 1), 0.05, 8),
    rotation: clamp(finite(raw.rotation, 0), -1440, 1440),
    opacity: clamp(finite(raw.opacity, 1), 0, 1),
    easing: oneOf(['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring'] as const, raw.easing, 'easeOut'),
    ...(keyframes ? { keyframes } : {}),
    speed: clamp(finite(raw.speed, 1), 0.1, 5),
    ...(raw.entrance === 'gentle' ? { entrance: 'gentle' as const } : {}),
  };
}

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;
const colour = (value: unknown, fallback: string): string =>
  typeof value === 'string' && HEX_COLOUR.test(value.trim()) ? value.trim().toLowerCase() : fallback;

function normalizeScene(raw: unknown): SceneSpec | undefined {
  if (!isRecord(raw)) return undefined;
  const bg = asArray(raw.bg);
  const glow = asArray(raw.glow);
  return {
    motif: oneOf(SCENE_MOTIFS, raw.motif, 'default'),
    bg: [colour(bg[0], '#141024'), colour(bg[1], '#06050d')],
    glow: [colour(glow[0], '#8b5cf6'), colour(glow[1], '#22d3ee')],
    accent: colour(raw.accent, '#c4b5fd'),
    seed: clamp(finite(raw.seed, 0.5), 0, 1),
  };
}

function normalizeMotionGraphic(raw: unknown): MotionGraphicClip | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (!id) return null;
  return {
    id,
    kind: 'motion-graphic',
    startFrame: Math.max(0, Math.round(finite(raw.startFrame, 0))),
    durationInFrames: Math.max(1, Math.round(finite(raw.durationInFrames, 90))),
    preset: oneOf(MOTION_GRAPHIC_PRESETS, raw.preset, 'title'),
    ...normalizeTransform(raw),
    ...(text(raw.text) ? { text: String(raw.text) } : {}),
    ...(text(raw.subtext) ? { subtext: String(raw.subtext) } : {}),
    ...(text(raw.accent) ? { accent: String(raw.accent) } : {}),
    ...(text(raw.textColor) ? { textColor: String(raw.textColor) } : {}),
    align: oneOf(['left', 'center', 'right'] as const, raw.align, 'center'),
    direction: oneOf(['left', 'right', 'up', 'down'] as const, raw.direction, 'right'),
    progress: clamp(finite(raw.progress, 1), 0, 1),
    ...(text(raw.src) ? { src: String(raw.src) } : {}),
    ...(typeof raw.setting === 'string' ? { setting: oneOf(SCENE_SETTINGS, raw.setting, 'mountains') } : {}),
    ...(typeof raw.mood === 'string' ? { mood: oneOf(SCENE_MOODS, raw.mood, 'night') } : {}),
    ...(typeof raw.weather === 'string' ? { weather: oneOf(SCENE_WEATHERS, raw.weather, 'none') } : {}),
    ...(typeof raw.subject === 'string' ? { subject: oneOf(SCENE_SUBJECTS, raw.subject, 'none') } : {}),
  };
}

function normalizeCartoon(raw: unknown): CartoonClip | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (!id) return null;
  const duration = Math.max(1, Math.round(finite(raw.durationInFrames, 120)));
  const sprite = isRecord(raw.sprite)
    ? {
        columns: Math.max(1, Math.round(finite(raw.sprite.columns, 1))),
        rows: Math.max(1, Math.round(finite(raw.sprite.rows, 1))),
        fps: clamp(finite(raw.sprite.fps, 12), 1, 60),
      }
    : undefined;
  return {
    id,
    kind: 'cartoon',
    startFrame: Math.max(0, Math.round(finite(raw.startFrame, 0))),
    durationInFrames: duration,
    preset: oneOf(CARTOON_PRESETS, raw.preset, 'character'),
    ...normalizeTransform(raw),
    character: oneOf(CARTOON_CHARACTERS, raw.character, 'milo'),
    pose: oneOf(CARTOON_POSES, raw.pose, 'idle'),
    expression: oneOf(CARTOON_EXPRESSIONS, raw.expression, 'happy'),
    effect: oneOf(CARTOON_EFFECTS, raw.effect, 'none'),
    palette: oneOf(CARTOON_PALETTES, raw.palette, 'sunset'),
    ...(text(raw.text) ? { text: String(raw.text) } : {}),
    ...(text(raw.subtext) ? { subtext: String(raw.subtext) } : {}),
    ...(text(raw.src) ? { src: String(raw.src) } : {}),
    ...(sprite ? { sprite } : {}),
    speechStartFrame: clamp(Math.round(finite(raw.speechStartFrame, 6)), 0, duration),
    speechEndFrame: clamp(Math.round(finite(raw.speechEndFrame, duration - 6)), 1, duration),
  };
}

/** Backfill missing/legacy tracks so older projects stay editable and renderable. */
export function normalizeTimeline(input: unknown, projectId?: string): Timeline {
  const raw = isRecord(input) ? input : {};
  const tracks = isRecord(raw.tracks) ? raw.tracks : {};
  const id = projectId ?? (typeof raw.projectId === 'string' ? raw.projectId : '');
  const fps = clamp(finite(raw.fps, 30), 1, 120);
  const paths = isRecord(raw.paths) ? raw.paths : {};
  const scene = normalizeScene(raw.scene);
  return {
    projectId: id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : id || 'Untitled',
    fps,
    width: Math.max(1, Math.round(finite(raw.width, 1080))),
    height: Math.max(1, Math.round(finite(raw.height, 1920))),
    paths: {
      linuxRoot: typeof paths.linuxRoot === 'string' ? paths.linuxRoot : '',
      clientRoot: typeof paths.clientRoot === 'string' ? paths.clientRoot : '',
    },
    ...(scene ? { scene } : {}),
    tracks: {
      video: asArray(tracks.video) as VideoClip[],
      broll: asArray(tracks.broll) as BrollClip[],
      captions: asArray(tracks.captions) as CaptionClip[],
      audio: asArray(tracks.audio) as AudioClip[],
      motionGraphics: asArray(tracks.motionGraphics).map(normalizeMotionGraphic).filter((clip): clip is MotionGraphicClip => Boolean(clip)),
      cartoons: asArray(tracks.cartoons).map(normalizeCartoon).filter((clip): clip is CartoonClip => Boolean(clip)),
    },
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function timelineDurationFrames(timeline: Pick<Timeline, 'tracks'>): number {
  const lengths = (Object.keys(timeline.tracks) as TimelineTrackName[]).flatMap((track) =>
    timeline.tracks[track].map((clip) => clip.startFrame + clip.durationInFrames),
  );
  return Math.max(1, ...lengths);
}

export const emptyTimeline = (projectId: string, name: string, root: string): Timeline => normalizeTimeline({
  projectId,
  name,
  fps: 30,
  width: 1080,
  height: 1920,
  paths: { linuxRoot: root, clientRoot: `Z:\\${projectId}` },
  tracks: { video: [], broll: [], captions: [], audio: [], motionGraphics: [], cartoons: [] },
});

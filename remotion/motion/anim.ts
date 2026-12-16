import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EasingFunction } from 'remotion';
import type { EasingName, OverlayKeyframe, OverlayTransform } from '../../types/timeline';

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * Vertical safe zones for 9:16 TikTok/Reels frames, as percentages of the height.
 * `TOP` is the status/UI band, `BOTTOM` is the TikTok/IG action bar + caption band that the apps
 * draw over the video. Overlays stay between the two; captions sit just above `BOTTOM`.
 */
export const SAFE_ZONE = { top: 12, bottom: 78 } as const;

/**
 * Responsive snap: a short scale punch (1 + strength → 1) that reads as a cut landing on the beat.
 * Clamped so the spring overshoot never leaves a visible dip below 1.
 */
export function snapIn(frame: number, fps: number, strength = 0.07): number {
  const progress = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 220, mass: 0.4 },
    durationInFrames: Math.max(3, Math.round((fps || 30) * 0.26)),
  });
  return 1 + (1 - clamp(progress, 0, 1)) * strength;
}

/** Slow micro-zoom/pan for footage so held shots are never frozen. */
export function microCamera(frame: number, durationInFrames: number): { scale: number; x: number; y: number } {
  const progress = clamp(frame / Math.max(1, durationInFrames), 0, 1);
  return {
    scale: 1.03 + progress * 0.045,
    x: Math.sin(frame / 95) * 0.9,
    y: Math.cos(frame / 120) * 0.7,
  };
}

export function easingFor(name: EasingName | undefined): EasingFunction {
  switch (name) {
    case 'linear': return Easing.linear;
    case 'easeIn': return Easing.in(Easing.cubic);
    case 'easeInOut': return Easing.inOut(Easing.cubic);
    case 'spring': return Easing.out(Easing.back(1.6));
    default: return Easing.out(Easing.cubic);
  }
}

/** Interpolate an overlay property through its optional keyframes. */
export function keyframedValue(
  clip: OverlayTransform,
  frame: number,
  property: keyof Omit<OverlayKeyframe, 'frame'>,
  fallback: number,
): number {
  const points = (clip.keyframes || [])
    .filter((keyframe) => typeof keyframe[property] === 'number')
    .map((keyframe) => ({ frame: keyframe.frame, value: keyframe[property] as number }))
    .sort((a, b) => a.frame - b.frame);
  if (!points.length) return fallback;
  if (points.length === 1) return points[0].value;
  return interpolate(frame, points.map((point) => point.frame), points.map((point) => point.value), {
    easing: easingFor(clip.easing),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
}

export type OverlayMotion = OverlayTransform & { durationInFrames: number; preset?: string; /** Where the clip starts on the composition timeline (0 = the opening frame). */ startFrame?: number };

/** Deterministic hash so a clip always animates the same way in preview and render. */
function seedOf(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

/** Entrance choreography. Picked per clip so consecutive overlays never move identically. */
export type EntranceStyle = 'rise' | 'slide-left' | 'slide-right' | 'pop' | 'drop' | 'wipe' | 'gentle';
const ENTRANCES: EntranceStyle[] = ['rise', 'pop', 'slide-left', 'slide-right', 'drop', 'wipe'];

function entranceFor(clip: OverlayMotion): EntranceStyle {
  // A slow long take reveals its layers softly instead of landing them on a cut.
  if (clip.entrance === 'gentle') return 'gentle';
  // Full-width bars read best rising into place; a horizontal wipe would hide their fill animation.
  if (clip.preset === 'progress') return 'rise';
  const seed = seedOf(`${clip.preset || ''}:${Math.round(clip.x)}:${Math.round(clip.y)}:${clip.durationInFrames}`);
  return ENTRANCES[seed % ENTRANCES.length];
}

export type OverlayMotionState = {
  frame: number;
  t: number;
  fps: number;
  width: number;
  height: number;
  enter: number;
  exit: number;
  entrance: EntranceStyle;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  /** Entrance/exit travel in pixels, before the CSS translate. */
  offsetX: number;
  offsetY: number;
  /** Slow ambient drift so a held overlay is never completely frozen. */
  driftX: number;
  driftY: number;
  /** 0..1 clip-path reveal (1 = fully visible); used by the horizontal wipe entrance. */
  reveal: number;
  /** 0..1 pulse helper for rings/badges. */
  pulse: number;
};

/**
 * Shared entrance/exit + transform resolver. Values are seeded by the clip's own props and its
 * frame, so previews and renders stay deterministic.
 *
 * Every clip gets one of six entrances (rise, pop, slide from either side, drop, wipe) and a mirrored
 * exit, plus a small ambient drift. That variety is what keeps a run of overlays from feeling stiff.
 */
export function useOverlayMotion(clip: OverlayMotion): OverlayMotionState {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const speed = clip.speed ?? 1;
  const t = frame * speed;
  // Short, snappy entrances: vertical edits land a layer within ~0.4s of its beat, not 0.55s. A
  // `gentle` layer instead takes most of a second so the reveal reads as a smooth fade/rise.
  const enterDuration = clip.entrance === 'gentle'
    ? Math.min(Math.round(fps * 0.9), Math.max(8, Math.floor(clip.durationInFrames * 0.35)))
    : Math.min(Math.round(fps * 0.42), Math.max(5, Math.floor(clip.durationInFrames * 0.3)));
  const entrance = spring({
    frame: t,
    fps,
    config: { damping: 12, stiffness: 185, mass: 0.55 },
    durationInFrames: enterDuration,
  });
  const exitDuration = Math.min(Math.round(fps * 0.3), Math.max(4, Math.floor(clip.durationInFrames * 0.2)));
  const exitStart = Math.max(0, clip.durationInFrames - exitDuration);
  const exit = interpolate(frame, [exitStart, Math.max(exitStart + 1, clip.durationInFrames)], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.in(Easing.cubic),
  });

  const baseX = keyframedValue(clip, t, 'x', clip.x);
  const baseY = keyframedValue(clip, t, 'y', clip.y);
  const baseScale = keyframedValue(clip, t, 'scale', clip.scale);
  const baseRotation = keyframedValue(clip, t, 'rotation', clip.rotation);
  const baseOpacity = keyframedValue(clip, t, 'opacity', clip.opacity);

  const entranceStyle = entranceFor(clip);
  const enter = clamp(entrance, 0, 1.15);
  // 1 → 0 while entering, so offsets below shrink to zero once the clip has landed.
  const rise = 1 - clamp(entrance, 0, 1);
  const exitTravel = 1 - exit;

  let offsetX = 0;
  let offsetY = 0;
  let scaleKick = 1;
  let rotationKick = 0;
  let reveal = 1;

  switch (entranceStyle) {
    case 'slide-left':
      offsetX = -rise * width * 0.55;
      break;
    case 'slide-right':
      offsetX = rise * width * 0.55;
      break;
    case 'drop':
      offsetY = -rise * height * 0.25;
      break;
    case 'pop':
      scaleKick = 0.6 + 0.4 * enter;
      rotationKick = -rise * 6;
      break;
    case 'wipe':
      reveal = clamp(entrance, 0, 1);
      break;
    case 'gentle':
      offsetY = rise * height * 0.02;
      scaleKick = 0.97 + 0.03 * enter;
      break;
    default:
      offsetY = rise * height * 0.075;
  }

  // Exits mirror the entrance so nothing simply blinks out of frame.
  if (entranceStyle === 'slide-left') offsetX -= exitTravel * width * 0.4;
  else if (entranceStyle === 'slide-right') offsetX += exitTravel * width * 0.4;
  else offsetY -= exitTravel * height * 0.05;

  const driftX = Math.cos(t / 23) * 1.8;
  const driftY = Math.sin(t / 17) * 2.4;

  return {
    frame,
    t,
    fps,
    width,
    height,
    enter,
    exit,
    entrance: entranceStyle,
    x: baseX,
    y: baseY,
    scale: baseScale * (0.9 + 0.1 * clamp(entrance, 0, 1.15)) * scaleKick,
    rotation: baseRotation + rotationKick + Math.sin(t / 19) * 0.6,
    // Only a layer that opens the video is already ~40% visible on frame 0 (so the thumbnail shows
    // its text). Every later layer starts invisible and fades in with its entrance: a floor there made
    // text pop up at 40% for a frame before it was due, which read as flicker.
    opacity: clamp(baseOpacity * ((clip.startFrame === 0 ? 0.4 : 0) + (clip.startFrame === 0 ? 0.6 : 1) * clamp(entrance, 0, 1)) * exit, 0, 1),
    offsetX,
    offsetY,
    driftX,
    driftY,
    reveal,
    pulse: (Math.sin(t / 6) + 1) / 2,
  };
}

/** Absolute positioning + transform shared by motion graphics and cartoons. */
export function overlayTransform(motion: OverlayMotionState): string {
  return (
    `translate(${motion.offsetX + motion.driftX}px, ${motion.offsetY + motion.driftY}px) ` +
    `rotate(${motion.rotation}deg) scale(${motion.scale})`
  );
}

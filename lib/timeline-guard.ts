import { timelineDurationFrames, type CaptionClip, type CartoonClip, type MotionGraphicClip, type Timeline } from '../types/timeline';

/**
 * Last line of defence for generated timelines (AI Director or local builder).
 *
 * A model can emit clips that look fine in JSON but flicker on screen: text that overlaps the next
 * caption, a layer that lasts 3 frames, the same card stacked twice, a negative start or a
 * fractional frame. This pass repairs those cases without touching the creative choices (positions,
 * wording, presets), and reports what it changed so the log can show it.
 */

const BACKDROP_PRESETS = new Set(['scene', 'image', 'sticker']);

type Timed = { startFrame: number; durationInFrames: number };

const whole = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback);

/** Integer, non-negative frames; a clip with no length left is dropped. */
function snapClips<T extends Timed>(clips: T[], total: number, fixes: Set<string>): T[] {
  const out: T[] = [];
  for (const clip of clips) {
    const startFrame = Math.max(0, whole(clip.startFrame));
    let durationInFrames = Math.max(0, whole(clip.durationInFrames));
    if (startFrame >= total) { fixes.add('layer di luar timeline dibuang'); continue; }
    if (startFrame + durationInFrames > total) { durationInFrames = total - startFrame; fixes.add('layer dipotong sebelum akhir timeline'); }
    if (durationInFrames < 1) { fixes.add('layer tanpa durasi dibuang'); continue; }
    if (startFrame !== clip.startFrame || durationInFrames !== clip.durationInFrames) fixes.add('frame dibulatkan');
    out.push({ ...clip, startFrame, durationInFrames });
  }
  return out;
}

function fixCaptions(captions: CaptionClip[], fps: number, fixes: Set<string>): CaptionClip[] {
  const sorted = captions
    .filter((clip) => {
      const ok = typeof clip.text === 'string' && clip.text.trim().length > 0;
      if (!ok) fixes.add('caption kosong dibuang');
      return ok;
    })
    .sort((a, b) => a.startFrame - b.startFrame);
  const minFrames = Math.max(4, Math.round(fps * 0.2));
  const out: CaptionClip[] = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const clip = { ...sorted[index] };
    const next = sorted[index + 1];
    // One caption at a time: a caption never runs into the one that follows it.
    if (next && clip.startFrame + clip.durationInFrames > next.startFrame) {
      clip.durationInFrames = next.startFrame - clip.startFrame;
      fixes.add('caption bertumpuk dirapikan');
    }
    if (clip.durationInFrames < minFrames) { fixes.add('caption terlalu singkat (kedip) dibuang'); continue; }
    out.push(clip);
  }
  return out;
}

/** Text layers that flash for a few frames read as a glitch: give them a readable hold or drop them. */
function fixTextLayers<T extends (MotionGraphicClip | CartoonClip)>(clips: T[], fps: number, total: number, fixes: Set<string>): T[] {
  const minHold = Math.max(8, Math.round(fps * 0.6));
  const out: T[] = [];
  for (const clip of clips) {
    const hasText = typeof clip.text === 'string' && clip.text.trim().length > 0;
    if (!hasText || ('preset' in clip && BACKDROP_PRESETS.has(clip.preset))) { out.push(clip); continue; }
    if (clip.durationInFrames >= minHold) { out.push(clip); continue; }
    const room = total - clip.startFrame;
    if (room >= minHold) {
      out.push({ ...clip, durationInFrames: minHold });
      fixes.add('teks singkat diperpanjang agar terbaca');
    } else {
      fixes.add('teks terlalu singkat (kedip) dibuang');
    }
  }
  return out;
}

/** The same text card twice at the same moment is a stutter, keep the first. */
function dropDuplicateText<T extends (MotionGraphicClip | CartoonClip)>(clips: T[], fixes: Set<string>): T[] {
  const kept: T[] = [];
  for (const clip of [...clips].sort((a, b) => a.startFrame - b.startFrame)) {
    const text = (clip.text || '').trim().toLowerCase();
    const twin = text && kept.find((other) => (other.text || '').trim().toLowerCase() === text
      && other.preset === clip.preset
      && clip.startFrame < other.startFrame + other.durationInFrames);
    if (twin) { fixes.add('teks ganda dibuang'); continue; }
    kept.push(clip);
  }
  return kept;
}

export function stabilizeTimeline(timeline: Timeline): { timeline: Timeline; fixes: string[] } {
  const fixes = new Set<string>();
  const fps = timeline.fps > 0 ? timeline.fps : 30;
  const total = timelineDurationFrames(timeline);
  const { tracks } = timeline;
  const next: Timeline = {
    ...timeline,
    tracks: {
      video: snapClips(tracks.video, total, fixes),
      broll: snapClips(tracks.broll, total, fixes),
      audio: snapClips(tracks.audio, total, fixes),
      captions: fixCaptions(snapClips(tracks.captions, total, fixes), fps, fixes),
      motionGraphics: dropDuplicateText(fixTextLayers(snapClips(tracks.motionGraphics, total, fixes), fps, total, fixes), fixes),
      cartoons: dropDuplicateText(fixTextLayers(snapClips(tracks.cartoons, total, fixes), fps, total, fixes), fixes),
    },
  };
  return { timeline: next, fixes: [...fixes] };
}

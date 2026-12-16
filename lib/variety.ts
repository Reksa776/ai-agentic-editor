import type { CartoonClip, MotionGraphicClip, Timeline } from '../types/timeline';

/**
 * Monotony check for a finished option. It measures the same targets the agent prompt states
 * (VARIETY_DIRECTIVE in lib/agent.ts) so `review_edit` can tell Claude exactly what to fix.
 */
export type VarietyIssue = { severity: 'fix' | 'note'; message: string; clipIds?: string[] };
export type VarietyReport = {
  ok: boolean;
  durationSec: number;
  stats: {
    characters: string[];
    poses: string[];
    expressions: string[];
    motionPresets: string[];
    backdrops: number;
    longestStillSec: number;
    movingCharacterShare: number;
    hyperframesShots: number;
  };
  issues: VarietyIssue[];
};

const TEXT_PRESETS = new Set(['title', 'hook', 'callout', 'kinetic', 'highlight', 'steps']);
const MAX_STILL_SEC = 2.5;
const MAX_BACKDROP_SEC = 7;

const end = (clip: { startFrame: number; durationInFrames: number }) => clip.startFrame + clip.durationInFrames;
const hasMove = (clip: CartoonClip | MotionGraphicClip) =>
  (clip.keyframes?.length || 0) >= 2 &&
  clip.keyframes!.some((frame, index, all) => index > 0 && ['x', 'y', 'scale', 'rotation'].some((key) => {
    const a = (all[index - 1] as unknown as Record<string, unknown>)[key];
    const b = (frame as unknown as Record<string, unknown>)[key];
    return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) > 0.01;
  }));

export function reviewVariety(timeline: Timeline): VarietyReport {
  const fps = timeline.fps || 30;
  const cartoons = [...timeline.tracks.cartoons].sort((a, b) => a.startFrame - b.startFrame);
  const graphics = [...timeline.tracks.motionGraphics].sort((a, b) => a.startFrame - b.startFrame);
  const characters = cartoons.filter((clip) => clip.preset === 'character');
  const textGraphics = graphics.filter((clip) => TEXT_PRESETS.has(clip.preset));
  const backdrops = graphics.filter((clip) => clip.preset === 'image' || clip.preset === 'scene');
  const shots = (timeline.tracks.broll || []).filter((clip) => clip.source === 'hyperframes');
  const allEnds = [
    ...timeline.tracks.audio.map(end),
    ...timeline.tracks.video.map(end),
    ...graphics.map(end),
    ...cartoons.map(end),
  ];
  const totalFrames = Math.max(1, ...allEnds);
  const durationSec = totalFrames / fps;
  const issues: VarietyIssue[] = [];

  const castNames = [...new Set(characters.map((clip) => clip.character || 'milo'))];
  const poses = [...new Set(characters.map((clip) => clip.pose || 'idle'))];
  const expressions = [...new Set(characters.map((clip) => clip.expression || 'happy'))];
  const motionPresets = [...new Set(graphics.map((clip) => clip.preset))];

  if (characters.length >= 4 && castNames.length < 2) {
    issues.push({ severity: 'fix', message: `Semua ${characters.length} klip karakter memakai "${castNames[0]}". Pakai minimal 2 karakter (milo, luna, zap) dan bagi peran per beat.` });
  }
  if (characters.length >= 4 && poses.length < 4) {
    issues.push({ severity: 'fix', message: `Pose karakter cuma ${poses.join(', ')}. Pakai minimal 4 pose (run, jump, celebrate, wave, point, idle) sesuai beat.` });
  }
  if (characters.length >= 4 && expressions.length < 3) {
    issues.push({ severity: 'fix', message: `Ekspresi cuma ${expressions.join(', ')}. Pakai minimal 3 ekspresi (surprised, thinking, excited, wink, happy).` });
  }

  const repeats: string[] = [];
  for (let index = 1; index < characters.length; index += 1) {
    const previous = characters[index - 1];
    const current = characters[index];
    if (previous.character === current.character && previous.pose === current.pose) repeats.push(current.id);
  }
  if (repeats.length) {
    issues.push({ severity: 'fix', message: `${repeats.length} klip karakter mengulang karakter + pose yang sama dengan klip sebelumnya.`, clipIds: repeats });
  }

  // Left/right ping-pong: the same two x anchors alternating is the most visible "template" tell.
  if (characters.length >= 5) {
    const sides = characters.map((clip) => (clip.x < 45 ? 'L' : clip.x > 55 ? 'R' : 'C'));
    const alternations = sides.filter((side, index) => index > 0 && side !== sides[index - 1] && side !== 'C').length;
    if (alternations >= characters.length - 2 && !sides.includes('C')) {
      issues.push({ severity: 'fix', message: 'Karakter hanya bolak-balik kiri/kanan. Variasikan: masuk dari luar frame, tengah, close-up (scale besar), atau dua karakter berdialog.' });
    }
  }

  const longCharacters = characters.filter((clip) => clip.durationInFrames > 2 * fps);
  const moving = longCharacters.filter(hasMove);
  const movingCharacterShare = longCharacters.length ? moving.length / longCharacters.length : 1;
  if (longCharacters.length >= 3 && movingCharacterShare < 0.5) {
    issues.push({
      severity: 'fix',
      message: `${longCharacters.length - moving.length} dari ${longCharacters.length} klip karakter >2 detik diam di tempat. Tambahkan keyframes (geser x/y, hop, push-in scale, miring rotation).`,
      clipIds: longCharacters.filter((clip) => !hasMove(clip)).map((clip) => clip.id),
    });
  }

  if (graphics.length >= 5 && motionPresets.length < 5) {
    issues.push({ severity: 'fix', message: `Hanya ${motionPresets.length} preset motion graphic (${motionPresets.join(', ')}). Pakai minimal 5 yang berbeda.` });
  }
  const presetRepeats: string[] = [];
  for (let index = 1; index < textGraphics.length; index += 1) {
    if (textGraphics[index].preset === textGraphics[index - 1].preset) presetRepeats.push(textGraphics[index].id);
  }
  if (presetRepeats.length >= 2) {
    issues.push({ severity: 'fix', message: `${presetRepeats.length}x preset teks yang sama muncul dua kali berturut-turut.`, clipIds: presetRepeats });
  }

  // Longest stretch with no new layer, keyframe or transition (captions alone are not a visual change).
  let longestStill = 0;
  let stillStart = 0;
  const visualChanges = [...new Set([0, totalFrames, ...[...graphics, ...cartoons].flatMap((clip) => [
    clip.startFrame, end(clip), ...(clip.keyframes || []).map((keyframe) => clip.startFrame + keyframe.frame),
  ]),
  // A HyperFrames shot is continuous animation: every second of it is a visual change.
  ...shots.flatMap((clip) => Array.from({ length: Math.ceil(clip.durationInFrames / fps) + 1 }, (_, index) => Math.min(end(clip), clip.startFrame + index * fps))),
  ])].filter((frame) => frame >= 0 && frame <= totalFrames).sort((a, b) => a - b);
  for (let index = 1; index < visualChanges.length; index += 1) {
    const gap = visualChanges[index] - visualChanges[index - 1];
    if (gap > longestStill) {
      longestStill = gap;
      stillStart = visualChanges[index - 1];
    }
  }
  const longestStillSec = longestStill / fps;
  if (longestStillSec > MAX_STILL_SEC + 0.5) {
    issues.push({ severity: 'fix', message: `Tidak ada perubahan visual selama ${longestStillSec.toFixed(1)} detik mulai ${(stillStart / fps).toFixed(1)}s. Isi dengan gerak kamera, ganti pose, sticker, atau transisi.` });
  }

  if (timeline.tracks.video.length === 0) {
    if (!backdrops.length) {
      issues.push({ severity: 'fix', message: 'Tidak ada backdrop. Pasang preset scene (tempat + suasana dari brief) dan ganti setiap 4-7 detik.' });
    } else {
      const longBackdrops = backdrops.filter((clip) => clip.durationInFrames / fps > MAX_BACKDROP_SEC && !hasMove(clip));
      if (longBackdrops.length) {
        issues.push({
          severity: 'fix',
          message: `${longBackdrops.length} backdrop tampil >${MAX_BACKDROP_SEC} detik tanpa gerak kamera. Pecah jadi beberapa plate atau beri keyframes scale/x.`,
          clipIds: longBackdrops.map((clip) => clip.id),
        });
      }
      const plates = new Set(backdrops.map((clip) => (clip.preset === 'scene' ? `scene:${clip.setting}:${clip.mood}:${clip.subject}` : clip.src)));
      if (backdrops.length >= 3 && plates.size < 2) {
        issues.push({ severity: 'fix', message: 'Semua backdrop sama. Setiap tempat/beat cerita butuh scene sendiri (setting, mood, subject berbeda).' });
      }
      const gradientPlates = backdrops.filter((clip) => clip.preset === 'image' && /\/bg-(?:ember-rose|ink-cyan|violet-drift)\./.test(clip.src || ''));
      if (gradientPlates.length && gradientPlates.length >= backdrops.length / 2) {
        issues.push({
          severity: 'fix',
          message: `${gradientPlates.length} backdrop memakai gradient abstrak dari library. Untuk cerita, ganti dengan preset scene yang menggambarkan tempatnya.`,
          clipIds: gradientPlates.map((clip) => clip.id),
        });
      }
    }
  }

  if (!cartoons.some((clip) => clip.preset === 'effect' || clip.preset === 'popup')) {
    issues.push({ severity: 'note', message: 'Belum ada comic effect/popup untuk punchline.' });
  }

  return {
    ok: !issues.some((issue) => issue.severity === 'fix'),
    durationSec: Math.round(durationSec * 10) / 10,
    stats: {
      characters: castNames,
      poses,
      expressions,
      motionPresets,
      backdrops: backdrops.length,
      longestStillSec: Math.round(longestStillSec * 10) / 10,
      hyperframesShots: shots.length,
      movingCharacterShare: Math.round(movingCharacterShare * 100) / 100,
    },
    issues,
  };
}

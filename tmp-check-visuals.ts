import { buildLocalOption } from './lib/options';
import { planScene } from './lib/scene';
import { planStoryForOption } from './lib/voiceover';
import { settleOverlayLayout, withOpeningHook } from './lib/overlays';
import { normalizeTimeline, timelineDurationFrames, type Timeline } from './types/timeline';
import { timeStoryBeats } from './lib/story';

const brief = 'Cara mengatur keuangan buat anak muda:\n1. Catat pengeluaran harian\n2. Sisihkan 20 persen di awal\n3. Punya dana darurat\nCTA: Simpan video ini';
const base: Timeline = normalizeTimeline({
  projectId: 'demo',
  name: 'atur-keuangan',
  fps: 30,
  width: 1080,
  height: 1920,
  paths: { linuxRoot: '', clientRoot: '' },
  tracks: { video: [], broll: [], captions: [], audio: [], motionGraphics: [], cartoons: [] },
});

for (const pacing of ['standard', 'slow'] as const) for (const variant of ['opsi-1', 'opsi-2'] as const) {
  const story = planStoryForOption(brief, { enabled: true, language: 'id', style: 'hangat', script: '', ...(pacing === 'slow' ? { pace: 'calm' as const } : {}) }, variant, 38, 'atur-keuangan');
  console.log(`\n===== ${variant} · ${pacing} =====`);
  console.log('SCRIPT:', story.script);
  console.log('BEATS:', story.beats.map((beat) => `${beat.kind}:${beat.spoken}`).join('\n       '));

  const scene = planScene({ brief, topic: story.topic, variant });
  console.log('SCENE:', JSON.stringify(scene));

  const voiceover = {
    src: 'voiceover/test.mp3', provider: 'test', durationSec: 34, language: 'id', style: 'hangat',
    script: story.script, synthetic: false, createdAt: new Date().toISOString(),
  } as any;

  const beats = timeStoryBeats(story, 34, 30);
  const { timeline } = buildLocalOption(base, { words: [] }, {
    id: variant, label: variant, summaryLead: variant, silenceThreshold: 0.6, wordsPerCaption: 4,
    captionStyle: 'hormozi', zoom: false, withCaptions: true, pacing, agentTimeoutMs: 0, maxTurns: 0,
  }, { prompt: brief, voiceover, beats });

  const durationFrames = timelineDurationFrames(timeline);
  const withHook = settleOverlayLayout(withOpeningHook(timeline.tracks.motionGraphics, {
    fps: 30, durationFrames, variant, accent: scene.accent, text: 'Atur keuangan, mulai dari sini', holdFrames: 72,
  }), 30);
  console.log('DURATION:', (durationFrames / 30).toFixed(1), 's · clips', withHook.length);
  for (const clip of withHook) {
    if (!['title', 'hook', 'callout', 'kinetic', 'highlight', 'steps', 'progress', 'wipe', 'zoom', 'image', 'sticker'].includes(clip.preset)) continue;
    console.log(`  ${String(clip.startFrame).padStart(4)}f +${String(clip.durationInFrames).padStart(3)} y=${clip.y} ${clip.preset.padEnd(9)} ${(clip.text || '').slice(0, 40)}`);
  }

  // Layout audit: safe zone + stacked text lanes.
  const text = withHook.filter((clip) => ['title', 'hook', 'callout', 'kinetic', 'highlight', 'steps'].includes(clip.preset));
  const outside = text.filter((clip) => clip.y < 14 || clip.y > 72);
  const stacked: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    for (let j = i + 1; j < text.length; j += 1) {
      const a = text[i];
      const b = text[j];
      const overlap = a.startFrame < b.startFrame + b.durationInFrames - 1 && b.startFrame < a.startFrame + a.durationInFrames - 1;
      if (overlap && Math.abs(a.y - b.y) < 9) stacked.push(`${a.preset}@${a.startFrame} vs ${b.preset}@${b.startFrame}`);
    }
  }
  const first = text.filter((clip) => clip.startFrame === 0);
  console.log(`AUDIT: outside-safe=${outside.length} stacked=${stacked.length} ${stacked.join(', ')} · frame0 layers=${first.length}`);
}

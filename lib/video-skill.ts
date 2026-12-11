import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveFfmpegTools } from './executables';
import { projectFilePath } from './projects';
import { analyzeReference, readReference, type ReferenceNotes } from './reference';
import { createSkill, type Skill } from './skills';

/**
 * Video → Skill.
 *
 * A reference clip is analysed for pacing, motion-graphic language, cartoon style, narration tone
 * and layout cues. When `OPENAI_API_KEY` and ffmpeg are available the analysis is multimodal
 * (sampled frames + metadata); otherwise a deterministic metadata heuristic is used and the
 * limitations are reported as warnings. The result is saved as a normal custom skill so it appears
 * in Prompting / Add Skill, can be toggled/edited/deleted, and is passed to the next generation.
 */

export type VideoStylePacing = {
  label: string;
  cutsPerMinute: number;
  note: string;
};

export type VideoStyleAnalysis = {
  referencePath: string;
  filename: string;
  durationSec: number;
  orientation: ReferenceNotes['orientation'];
  /** Whether the reference has an audio stream (when metadata was readable). */
  hasAudio?: boolean;
  pacing: VideoStylePacing;
  motionGraphics: string[];
  cartoonStyle: string;
  narrationTone: string;
  layoutCues: string[];
  summary: string;
  source: 'openai' | 'heuristic';
  /** Project-relative frame paths that were sampled. */
  frames: string[];
  /** Browser URLs for the sampled frames (served through /media). */
  frameUrls: string[];
  warnings: string[];
  analyzedAt: string;
};

export type VideoToSkillResult = {
  analysis: VideoStyleAnalysis;
  skill: Skill;
  reference: ReferenceNotes;
};

const MAX_FRAMES = 4;

function runBinary(bin: string, args: string[], timeoutMs: number): Promise<void> {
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
      finish(new Error(`Perintah ${path.basename(bin)} timeout setelah ${timeoutMs}ms.`));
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
      finish(code === 0 ? undefined : new Error(stderr.trim() || `${path.basename(bin)} keluar dengan kode ${code}.`));
    });
  });
}

type FrameResult = { frames: string[]; buffers: Uint8Array[]; warnings: string[] };

/** Sample a handful of frames so a multimodal model can see the reference's visual language. */
async function extractFrames(projectId: string, notes: ReferenceNotes): Promise<FrameResult> {
  const warnings: string[] = [];
  let tools: Awaited<ReturnType<typeof resolveFfmpegTools>>;
  try {
    tools = await resolveFfmpegTools();
  } catch (error) {
    warnings.push(
      `ffmpeg/ffprobe belum tersedia: ${error instanceof Error ? error.message : String(error)} ` +
      'Analisis memakai metadata video saja; ekstraksi frame dan audio dilewati.',
    );
    return { frames: [], buffers: [], warnings };
  }

  const directory = projectFilePath(projectId, 'reference/frames');
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(directory, { recursive: true });
  const absolute = projectFilePath(projectId, notes.path);
  const duration = notes.durationSec > 0 ? notes.durationSec : 3;
  const ratios = [0.08, 0.32, 0.58, 0.84].slice(0, MAX_FRAMES);

  for (const [index, ratio] of ratios.entries()) {
    const at = Math.max(0.1, duration * ratio);
    const relative = `reference/frames/frame-${index + 1}.jpg`;
    try {
      await runBinary(
        tools.ffmpeg,
        ['-hide_banner', '-loglevel', 'error', '-ss', at.toFixed(2), '-i', absolute, '-frames:v', '1', '-vf', 'scale=480:-2', projectFilePath(projectId, relative)],
        20_000,
      );
      const stat = await fs.stat(projectFilePath(projectId, relative));
      if (stat.size < 200) throw new Error('frame kosong');
    } catch (error) {
      warnings.push(`Frame ${index + 1} tidak bisa diekstrak: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const files = (await fs.readdir(directory).catch(() => [] as string[])).filter((file) => file.endsWith('.jpg')).sort();
  const frames = files.map((file) => `reference/frames/${file}`);
  const buffers: Uint8Array[] = [];
  for (const file of frames) {
    const buffer: Uint8Array | null = await fs.readFile(projectFilePath(projectId, file)).catch(() => null);
    if (buffer && buffer.length) buffers.push(buffer);
  }
  return { frames, buffers, warnings };
}

function cutsPerMinuteOf(notes: ReferenceNotes): number {
  const seconds = Math.min(notes.durationSec || 0, 120);
  return seconds > 0 ? notes.estimatedCuts / (seconds / 60) : 0;
}

function pacingLabel(cutsPerMinute: number, durationSec: number): VideoStylePacing {
  if (!durationSec) {
    return { label: 'Belum terukur', cutsPerMinute: 0, note: 'Metadata video tidak bisa dibaca; tempo mengikuti beat naskah saat generate.' };
  }
  if (cutsPerMinute >= 40) {
    return { label: 'Sangat cepat', cutsPerMinute, note: `≈${Math.round(cutsPerMinute)} cut/menit. Ganti visual tiap 1–1,5 detik dan jaga hook di frame pertama.` };
  }
  if (cutsPerMinute >= 20) {
    return { label: 'Cepat', cutsPerMinute, note: `≈${Math.round(cutsPerMinute)} cut/menit. Potongan rapat, satu ide per beat, tanpa jeda panjang.` };
  }
  if (cutsPerMinute >= 8) {
    return { label: 'Sedang', cutsPerMinute, note: `≈${Math.round(cutsPerMinute)} cut/menit. Beri ruang untuk overlay dan biarkan poin utama terbaca.` };
  }
  return { label: 'Lambat / long take', cutsPerMinute, note: `≈${Math.round(cutsPerMinute)} cut/menit. Gunakan gerakan halus dan highlight bertahap agar tidak membosankan.` };
}

function heuristicAnalysis(notes: ReferenceNotes): Omit<VideoStyleAnalysis, 'source' | 'frames' | 'frameUrls' | 'warnings'> {
  const cutsPerMinute = cutsPerMinuteOf(notes);
  const pacing = pacingLabel(cutsPerMinute, notes.durationSec);
  const fast = cutsPerMinute >= 20 || (notes.durationSec > 0 && notes.durationSec <= 20);
  const vertical = notes.orientation === 'vertical';
  const boldCaptions = /bold|hormozi|word-highlight/i.test(notes.captionStyle);
  const hasAudio = notes.hasAudio;

  const motionGraphics = [
    fast ? 'Hook card besar di 2 detik pertama, lalu kinetic text per kata pada beat cepat.' : 'Title card bersih di awal dengan reveal halus dan highlight pada poin utama.',
    'Callout badge singkat pada beat kunci (2–5 kata).',
    'Progress bar tipis di area aman bawah sebagai penanda tempo.',
    ...(fast ? ['Wipe atau zoom transition pada pergantian beat, maksimal satu per 5 detik.'] : ['Highlight marker untuk menandai frasa penting tanpa mengganggu visual.']),
  ];

  const cartoonStyle = vertical
    ? 'Karakter kartun ekspresif di sisi kanan frame, pose wave/point, speech bubble pendek, dan comic effect pada punchline.'
    : 'Maskot kartun minimal dengan gerakan idle/wave halus dan comic accent secukupnya agar visual tetap rapi.';

  const narrationTone = hasAudio === false
    ? 'Tidak ada audio narasi terdeteksi: andalkan teks, kartun, musik ritmis, dan CTA visual.'
    : fast
      ? 'Narasi pendek dan langsung: hook di kalimat pertama, satu ide per kalimat, CTA tegas di akhir.'
      : 'Narasi tenang dan menjelaskan: kalimat pendek, jeda kecil antar poin, CTA lembut di akhir.';

  const layoutCues = [
    vertical ? 'Layout 9:16: subjek di tengah, teks di area aman atas/tengah, caption di 12% bawah.' : 'Layout horizontal: subjek di tengah, caption lower-third dengan margin aman.',
    boldCaptions ? 'Caption bold dengan kata kunci berwarna kuning dan word-highlight.' : notes.captionStyle,
    'Satu fokus visual per beat; jangan menumpuk callout, kartun, dan caption pada waktu yang sama.',
  ];

  const summary = [
    `Referensi ${notes.filename} (${notes.durationSec ? `${notes.durationSec.toFixed(1)}s` : 'durasi tidak terdeteksi'}, ${notes.orientation}).`,
    `Tempo ${pacing.label.toLowerCase()} (${notes.cutPacing}).`,
    `Motion graphic: ${motionGraphics[0]}`,
    `Kartun: ${cartoonStyle}`,
    `Narasi: ${narrationTone}`,
  ].join(' ').slice(0, 900);

  return {
    referencePath: notes.path,
    filename: notes.filename,
    durationSec: notes.durationSec,
    orientation: notes.orientation,
    hasAudio,
    pacing,
    motionGraphics,
    cartoonStyle,
    narrationTone,
    layoutCues,
    summary,
    analyzedAt: new Date().toISOString(),
  };
}

const textValue = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

const listValue = (value: unknown, maxItems: number, maxChars: number): string[] | undefined => {
  const raw = typeof value === 'string' ? value.split(/[;\n]+/) : Array.isArray(value) ? value : null;
  if (!raw) return undefined;
  const items = raw.map((item) => textValue(item, maxChars)).filter((item): item is string => Boolean(item)).slice(0, maxItems);
  return items.length ? items : undefined;
};

type AiAnalysis = Pick<VideoStyleAnalysis, 'pacing' | 'motionGraphics' | 'cartoonStyle' | 'narrationTone' | 'layoutCues' | 'summary'>;

/** Optional multimodal pass: send sampled frames + metadata to an OpenAI vision model. */
async function analyzeWithOpenAI(
  notes: ReferenceNotes,
  buffers: Uint8Array[],
  heuristic: ReturnType<typeof heuristicAnalysis>,
  warnings: string[],
): Promise<AiAnalysis | null> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) {
    warnings.push('OPENAI_API_KEY belum diset: analisis video memakai heuristik metadata. Set key untuk analisis multimodal frame + teks.');
    return null;
  }

  const model = process.env.SKILL_VISION_MODEL?.trim() || 'gpt-4o-mini';
  const prompt = [
    'Analisis video referensi untuk gaya editing short-form. Jawab HANYA JSON valid dengan bentuk:',
    '{"pacing":{"label":"...","note":"..."},"motionGraphics":["..."],"cartoonStyle":"...","narrationTone":"...","layoutCues":["..."],"summary":"..."}',
    'Isi dalam Bahasa Indonesia, ringkas dan operasional (langsung bisa dipakai sebagai aturan editing).',
    `Metadata: file=${notes.filename}; durasi=${notes.durationSec.toFixed(2)}s; orientasi=${notes.orientation}; cut=${notes.estimatedCuts}; tempo=${notes.cutPacing}; hook=${notes.hookStyle}; caption=${notes.captionStyle}; hasAudio=${String(notes.hasAudio ?? 'unknown')}.`,
    buffers.length
      ? `Lampiran: ${buffers.length} frame contoh dari video (urutan waktu). Analisis komposisi, jenis motion graphic/teks, gaya animasi kartun, tone narasi/VO, dan layout/visual cue.`
      : 'Tidak ada frame terlampir: simpulkan dari metadata dan tandai ketidakpastian pada summary.',
  ].join('\n');

  const content: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
  for (const buffer of buffers.slice(0, MAX_FRAMES)) {
    content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${Buffer.from(buffer).toString('base64')}` } });
  }

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You are a video style analyst. Reply with JSON only.' },
          { role: 'user', content },
        ],
        response_format: { type: 'json_object' },
        max_tokens: 900,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`OpenAI ${response.status}: ${detail.slice(0, 300)}`);
    }
    const data = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
    const raw = data.choices?.[0]?.message?.content;
    const parsed = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, '')) as Record<string, unknown>;
    const pacingRaw = parsed.pacing;
    const pacingRecord = pacingRaw && typeof pacingRaw === 'object' ? pacingRaw as Record<string, unknown> : null;
    const pacingLabelText = typeof pacingRaw === 'string' ? pacingRaw : textValue(pacingRecord?.label, 80);
    const pacingNote = textValue(pacingRecord?.note, 400) || textValue(parsed.pacingNote, 400);
    const motionGraphics = listValue(parsed.motionGraphics, 6, 240);
    const cartoonStyle = textValue(parsed.cartoonStyle, 500);
    const narrationTone = textValue(parsed.narrationTone, 500);
    const layoutCues = listValue(parsed.layoutCues, 6, 240);
    const summary = textValue(parsed.summary, 900);
    if (!pacingLabelText && !motionGraphics && !cartoonStyle && !narrationTone && !layoutCues && !summary) {
      throw new Error('respons tidak berisi field analisis yang dikenali');
    }
    return {
      pacing: {
        label: pacingLabelText || heuristic.pacing.label,
        cutsPerMinute: heuristic.pacing.cutsPerMinute,
        note: pacingNote || heuristic.pacing.note,
      },
      motionGraphics: motionGraphics || heuristic.motionGraphics,
      cartoonStyle: cartoonStyle || heuristic.cartoonStyle,
      narrationTone: narrationTone || heuristic.narrationTone,
      layoutCues: layoutCues || heuristic.layoutCues,
      summary: summary || heuristic.summary,
    };
  } catch (error) {
    warnings.push(`Analisis multimodal gagal (${error instanceof Error ? error.message : String(error)}); memakai heuristik metadata.`);
    return null;
  }
}

function skillRule(analysis: VideoStyleAnalysis): string {
  return [
    `Terapkan gaya editing dari video referensi "${analysis.filename}" (${analysis.durationSec ? `${analysis.durationSec.toFixed(1)} detik` : 'durasi tidak terdeteksi'}, ${analysis.orientation}).`,
    `Pacing/tempo: ${analysis.pacing.label}. ${analysis.pacing.note}`,
    `Motion graphic: ${analysis.motionGraphics.join('; ')}.`,
    `Animasi kartun: ${analysis.cartoonStyle}`,
    `Narasi / Voice Over: ${analysis.narrationTone}`,
    `Layout & visual cue: ${analysis.layoutCues.join('; ')}.`,
    'Terapkan ke Opsi 1 dan Opsi 2: hook/title card di 2 detik pertama, kinetic text atau callout pada beat kunci, progress bar tipis, dan caption yang mengikuti beat narasi. Opsi 1 lebih rapi, Opsi 2 lebih cepat dan punchy.',
  ].join('\n').slice(0, 4000);
}

function skillName(analysis: VideoStyleAnalysis): string {
  const base = analysis.filename.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Referensi';
  return `Gaya Referensi · ${base}`.slice(0, 70);
}

async function saveSkill(analysis: VideoStyleAnalysis): Promise<Skill> {
  const input = {
    name: skillName(analysis),
    description: analysis.summary.slice(0, 500),
    rule: skillRule(analysis),
  };
  try {
    return await createSkill(input);
  } catch (error) {
    if (!/already exists/i.test(error instanceof Error ? error.message : String(error))) throw error;
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    return createSkill({ ...input, name: `${input.name.slice(0, 68)} ${stamp}`.slice(0, 80) });
  }
}

async function resolveReference(projectId: string, requestedPath?: string): Promise<ReferenceNotes> {
  const relative = requestedPath?.trim();
  if (relative) return analyzeReference(projectId, relative);
  const existing = await readReference(projectId);
  if (!existing?.path) {
    throw new Error('Belum ada video referensi. Upload video referensi atau kirim path footage project untuk dianalisis.');
  }
  return analyzeReference(projectId, existing.path);
}

export async function analyzeVideoToSkill(projectId: string, requestedPath?: string): Promise<VideoToSkillResult> {
  const reference = await resolveReference(projectId, requestedPath);
  const heuristic = heuristicAnalysis(reference);
  const { frames, buffers, warnings } = await extractFrames(projectId, reference);
  for (const warning of reference.warnings) {
    if (!warnings.includes(warning)) warnings.push(warning);
  }
  if (!buffers.length && reference.durationSec > 0) {
    warnings.push('Tidak ada frame yang bisa dianalisis; hasil skill memakai metadata durasi/orientasi/cut saja.');
  }

  const ai = await analyzeWithOpenAI(reference, buffers, heuristic, warnings);
  const analysis: VideoStyleAnalysis = {
    ...heuristic,
    ...(ai || {}),
    source: ai ? 'openai' : 'heuristic',
    frames,
    frameUrls: frames.map((file) => `/media/${encodeURIComponent(projectId)}/${file.split('/').map(encodeURIComponent).join('/')}`),
    warnings: [...new Set(warnings)],
    analyzedAt: new Date().toISOString(),
  };

  const skill = await saveSkill(analysis);
  return { analysis, skill, reference };
}


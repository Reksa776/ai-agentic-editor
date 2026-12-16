import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { executableSearchPath, resolveExecutable, resolveFfmpegTools } from './executables';
import { publish } from './events';
import {
  CARTOON_CHARACTER_CATALOG, CARTOON_EFFECT_LABELS, CARTOON_EXPRESSION_LABELS, CARTOON_POSE_LABELS,
  MOTION_GRAPHIC_CATALOG,
} from './overlays';
import { projectFilePath, readProjectJson, writeProjectJson } from './projects';
import { analyzeReference, readReference, type ReferenceNotes } from './reference';
import { createSkill, type Skill } from './skills';

/**
 * Video → Skill.
 *
 * 1. `ffmpeg` samples stills from the reference and builds a 3-column contact sheet.
 * 2. Claude Code (`claude -p`, Read tool enabled) *looks at every frame* and returns a structured
 *    description of the look: pacing, transitions, motion-graphic devices, cartoon style, narration
 *    tone, layout lanes, palette and anti-monotony rules. `OPENAI_API_KEY` is only a fallback.
 * 3. The analysis is compiled into a rule that is expressed in this project's own Remotion
 *    vocabulary (motion-graphic presets, cartoon characters, y-lanes, safe zone), saved as a normal
 *    custom skill in `<PROJECTS_ROOT>/skills.json`, and written as `.claude/skills/ref-<slug>/SKILL.md`
 *    so Claude Code can load the same contract.
 *
 * When Claude Code is unavailable the runs falls back to OpenAI vision (if configured) and finally
 * to a metadata heuristic — each fallback is reported as a warning, never silently.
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
  /** Average seconds between visible changes in the reference; drives the overlay cadence. */
  beatSeconds: number;
  /** How the reference moves from shot to shot (hard cuts, dissolves, camera drift, …). */
  transition?: string;
  motionGraphics: string[];
  cartoonStyle: string;
  narrationTone: string;
  layoutCues: string[];
  typography?: string;
  palette: string[];
  /** Rules that keep a new edit from repeating the same element on every beat. */
  antiMonotony: string[];
  summary: string;
  source: 'claude' | 'openai' | 'heuristic';
  /** Frames actually seen by the analysis model. */
  framesRead?: number;
  /** Project-relative frame paths that were sampled. */
  frames: string[];
  /** Browser URLs for the sampled frames (served through /media). */
  frameUrls: string[];
  contactSheet?: string;
  contactSheetUrl?: string;
  /** Claude Code details for the analysis run (model, duration, how many frames were read). */
  agent?: { bin: string; model?: string; durationMs: number; framesRead: number; toolCalls: number };
  warnings: string[];
  analyzedAt: string;
};

export type VideoToSkillResult = {
  analysis: VideoStyleAnalysis;
  skill: Skill;
  reference: ReferenceNotes;
  /** Absolute path of the generated `.claude/skills/<slug>/SKILL.md`. */
  skillFile: string;
};

export type SkillRunSnapshot = {
  status: 'running' | 'done' | 'error';
  running: boolean;
  message?: string;
  startedAt: string;
  updatedAt: string;
  analysis?: VideoStyleAnalysis;
  skill?: Skill;
  reference?: ReferenceNotes;
  skillFile?: string;
  error?: string;
};

const FRAME_COUNT = Math.min(12, Math.max(4, Math.round(Number(process.env.SKILL_FRAME_COUNT) || 9)));
const FRAME_WIDTH = Math.max(480, Math.round(Number(process.env.SKILL_FRAME_WIDTH) || 720));
const MAX_OPENAI_FRAMES = 4;
const ANALYSIS_FILE = 'reference-skill.json';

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

type FrameResult = { frames: string[]; absoluteFrames: string[]; contactSheet?: string; warnings: string[] };

/** Sample stills + a contact sheet so Claude Code can literally see the reference's visual language. */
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
    return { frames: [], absoluteFrames: [], warnings };
  }

  const directory = projectFilePath(projectId, 'reference/frames');
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(directory, { recursive: true });
  const absolute = projectFilePath(projectId, notes.path);
  const duration = notes.durationSec > 0 ? notes.durationSec : 3;
  const ratios = Array.from({ length: FRAME_COUNT }, (_, index) => (index + 0.5) / FRAME_COUNT);

  for (const [index, ratio] of ratios.entries()) {
    const at = Math.max(0.05, Math.min(duration - 0.05, duration * ratio));
    const relative = `reference/frames/frame-${String(index + 1).padStart(2, '0')}.jpg`;
    try {
      await runBinary(
        tools.ffmpeg,
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-ss', at.toFixed(2), '-i', absolute,
          '-frames:v', '1', '-vf', `scale=${FRAME_WIDTH}:-2`, '-q:v', '3',
          projectFilePath(projectId, relative),
        ],
        25_000,
      );
      const stat = await fs.stat(projectFilePath(projectId, relative));
      if (stat.size < 300) throw new Error('frame kosong');
    } catch (error) {
      warnings.push(`Frame ${index + 1} tidak bisa diekstrak: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const files = (await fs.readdir(directory).catch(() => [] as string[]))
    .filter((file) => /^frame-\d+\.jpg$/.test(file))
    .sort();
  const frames = files.map((file) => `reference/frames/${file}`);

  // A 3-wide contact sheet keeps the whole rhythm in one image; Claude sees the order at a glance.
  let contactSheet: string | undefined;
  if (files.length >= 3) {
    const rows = Math.floor(files.length / 3);
    const relative = 'reference/frames/contact-sheet.jpg';
    try {
      await runBinary(
        tools.ffmpeg,
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-start_number', '1', '-i', path.join(directory, 'frame-%02d.jpg'),
          '-vf', `scale=360:-2,tile=3x${rows}:padding=8:margin=8:color=0x0b0b0f`,
          '-frames:v', '1', '-q:v', '3',
          projectFilePath(projectId, relative),
        ],
        30_000,
      );
      const stat = await fs.stat(projectFilePath(projectId, relative));
      if (stat.size > 500) contactSheet = relative;
    } catch (error) {
      warnings.push(`Contact sheet tidak bisa dibuat: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    frames,
    absoluteFrames: [...frames, ...(contactSheet ? [contactSheet] : [])].map((file) => projectFilePath(projectId, file)),
    contactSheet,
    warnings,
  };
}

function cutsPerMinuteOf(notes: ReferenceNotes): number {
  const seconds = Math.min(notes.durationSec || 0, 120);
  return seconds > 0 ? notes.estimatedCuts / (seconds / 60) : 0;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Reference cadence in seconds between visual changes; drives every overlay rule. */
function beatSecondsOf(cutsPerMinute: number, durationSec: number): number {
  if (!durationSec || !Number.isFinite(cutsPerMinute) || cutsPerMinute <= 0) return 3;
  return Number(clamp(60 / cutsPerMinute, 1.2, 8).toFixed(2));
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

const motionPresets = MOTION_GRAPHIC_CATALOG.map((preset) => preset.value);
const cartoonCharacters = CARTOON_CHARACTER_CATALOG.map((character) => character.value);
const cartoonPoses = Object.keys(CARTOON_POSE_LABELS);
const cartoonExpressions = Object.keys(CARTOON_EXPRESSION_LABELS);
const cartoonEffects = Object.keys(CARTOON_EFFECT_LABELS);

const DEFAULT_ANTI_MONOTONY = [
  'Jangan pernah menaruh dua layer teks di lane yang sama pada frame yang sama; setiap clip harus selesai sebelum lane itu dipakai lagi.',
  'Ganti preset tiap beat (hook → callout → kinetic → highlight → steps); jangan mengulang preset yang sama dua beat berturut-turut.',
  'Satu ide per beat, 2–6 kata. Jika satu poin butuh dua kalimat, pecah menjadi dua beat terpisah.',
  'Maksimal satu kartun di layar pada satu waktu, di x 68–80 y 46–58, dan tidak pernah di lane headline.',
  'Wipe/zoom hanya untuk pergantian babak, bukan tiap beat: maksimal satu per 8 detik.',
];

const DEFAULT_PALETTE = ['#fde047', '#22d3ee', '#f472b6'];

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
  ].join(' ').slice(0, 600);

  return {
    referencePath: notes.path,
    filename: notes.filename,
    durationSec: notes.durationSec,
    orientation: notes.orientation,
    hasAudio,
    pacing,
    beatSeconds: beatSecondsOf(cutsPerMinute, notes.durationSec),
    transition: 'Belum dianalisis dari frame.',
    motionGraphics,
    cartoonStyle,
    narrationTone,
    layoutCues,
    typography: vertical ? 'Caption kapital, tebal, satu baris, 2–4 kata.' : 'Caption minimal, satu baris, margin aman.',
    palette: DEFAULT_PALETTE,
    antiMonotony: DEFAULT_ANTI_MONOTONY,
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

function paletteValue(value: unknown, maxItems = 5): string[] | undefined {
  const raw = typeof value === 'string' ? value.split(/[\s,;]+/) : Array.isArray(value) ? value : null;
  if (!raw) return undefined;
  const colors = raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => /^#?[0-9a-f]{3,8}$/i.test(item))
    .map((item) => (item.startsWith('#') ? item.toLowerCase() : `#${item.toLowerCase()}`))
    .slice(0, maxItems);
  return colors.length ? colors : undefined;
}

/** Extract the first JSON object from a model reply (tolerates ```json fences and prose). */
function extractJsonObject(text: string): string | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).replace(/^\uFEFF/, '');
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  return body.slice(start, end + 1);
}

type VisionAnalysis = {
  pacing: VideoStylePacing;
  beatSeconds: number;
  transition?: string;
  motionGraphics: string[];
  cartoonStyle: string;
  narrationTone: string;
  layoutCues: string[];
  typography?: string;
  palette: string[];
  antiMonotony: string[];
  summary: string;
};

/** Validate and clamp a parsed vision reply against the heuristic baseline. */
function toVisionAnalysis(parsed: Record<string, unknown>, heuristic: ReturnType<typeof heuristicAnalysis>): VisionAnalysis | null {
  const pacingRaw = parsed.pacing;
  const pacingRecord = pacingRaw && typeof pacingRaw === 'object' ? pacingRaw as Record<string, unknown> : null;
  const pacingLabelText = typeof pacingRaw === 'string' ? pacingRaw : textValue(pacingRecord?.label, 80);
  const pacingNote = textValue(pacingRecord?.note, 400);
  const motionGraphics = listValue(parsed.motionGraphics, 6, 240);
  const cartoonStyle = textValue(parsed.cartoonStyle, 500);
  const narrationTone = textValue(parsed.narrationTone, 500);
  const layoutCues = listValue(parsed.layoutCues, 6, 240);
  const summary = textValue(parsed.summary, 900);
  const hasSignal = Boolean(pacingLabelText || motionGraphics || cartoonStyle || narrationTone || layoutCues || summary);
  if (!hasSignal) return null;

  const beatRaw = Number(parsed.beatSeconds);
  const beatSeconds = Number.isFinite(beatRaw) && beatRaw > 0
    ? Number(clamp(beatRaw, 1, 8).toFixed(2))
    : heuristic.beatSeconds;

  return {
    pacing: {
      label: pacingLabelText || heuristic.pacing.label,
      cutsPerMinute: heuristic.pacing.cutsPerMinute,
      note: pacingNote || heuristic.pacing.note,
    },
    beatSeconds,
    transition: textValue(parsed.transition, 400),
    motionGraphics: motionGraphics || heuristic.motionGraphics,
    cartoonStyle: cartoonStyle || heuristic.cartoonStyle,
    narrationTone: narrationTone || heuristic.narrationTone,
    layoutCues: layoutCues || heuristic.layoutCues,
    typography: textValue(parsed.typography, 400),
    palette: paletteValue(parsed.palette) || heuristic.palette,
    antiMonotony: listValue(parsed.antiMonotony, 5, 240) || heuristic.antiMonotony,
    summary: summary || heuristic.summary,
  };
}

type VisionRun = {
  ok: boolean;
  reason: string;
  reply: string;
  bin: string;
  model?: string;
  durationMs: number;
  framesRead: number;
  toolCalls: number;
  warnings: string[];
};

function buildVisionPrompt(notes: ReferenceNotes, frameFiles: string[]): string {
  const numbered = frameFiles.map((file, index) => `${index + 1}. ${file}`).join('\n');
  return [
    'You are a senior short-form video art director. Learn the look of a reference video by LOOKING at its extracted frames.',
    '',
    'Step 1 — call the Read tool on every file below, in this order. Each file is a JPEG still from the reference video:',
    numbered,
    '',
    'The last file (contact-sheet.jpg) shows all stills in playback order. Never answer before reading them: the frames are the only source of truth, and repository source is off-limits.',
    '',
    `Video metadata (ffprobe): file=${notes.filename}; duration=${notes.durationSec.toFixed(2)}s; ${notes.width}x${notes.height}; orientation=${notes.orientation}; hard scene cuts=${notes.estimatedCuts}; audio stream=${notes.hasAudio === undefined ? 'unknown' : notes.hasAudio ? 'yes' : 'no'}.`,
    '',
    'Step 2 — answer with ONE JSON object and nothing else (no prose, no markdown fence):',
    '{',
    '  "pacing": {"label": "...", "note": "..."},',
    '  "beatSeconds": 2.4,',
    '  "transition": "...",',
    '  "motionGraphics": ["..."],',
    '  "cartoonStyle": "...",',
    '  "narrationTone": "...",',
    '  "layoutCues": ["..."],',
    '  "typography": "...",',
    '  "palette": ["#rrggbb"],',
    '  "antiMonotony": ["..."],',
    '  "summary": "..."',
    '}',
    'Field rules:',
    '- Write every value in Bahasa Indonesia, operational and specific (numbers, positions in % of frame height, colours).',
    '- beatSeconds = average seconds between visible changes across the stills (1.0–8.0).',
    '- motionGraphics: max 6 concrete on-screen devices — what it is, where it sits, how it enters.',
    '- layoutCues: max 6 lines about where text/captions sit, which lanes are used, which areas stay empty.',
    '- antiMonotony: max 5 rules that stop a new video from repeating the same element every beat.',
    '- Describe STYLE only. Never quote the reference wording, brand, or topic.',
    '- summary: max 600 characters.',
  ].join('\n');
}

/**
 * Run Claude Code with only the `Read` built-in tool so it must consume the extracted frames.
 * Success requires at least one frame to have been read when frames exist.
 */
async function runClaudeVision(input: {
  notes: ReferenceNotes;
  frameFiles: string[];
  framesDir: string;
}): Promise<VisionRun> {
  const startedAt = Date.now();
  const appRoot = process.env.APP_ROOT || process.cwd();
  const warnings: string[] = [];
  let bin: string;
  try {
    bin = await resolveExecutable('claude', process.env.CLAUDE_BIN, { searchPath: await executableSearchPath() });
  } catch (error) {
    return {
      ok: false,
      reason: `Claude Code CLI tidak tersedia: ${error instanceof Error ? error.message : String(error)} Set CLAUDE_BIN ke path binary claude.`,
      reply: '',
      bin: '',
      durationMs: 0,
      framesRead: 0,
      toolCalls: 0,
      warnings,
    };
  }

  const prompt = buildVisionPrompt(input.notes, input.frameFiles);
  const args = [
    '-p', prompt,
    '--verbose', '--output-format', 'stream-json',
    // Only Read is exposed: the analysis cannot write, run bash or wander the repository.
    '--tools', 'Read',
    '--add-dir', input.framesDir,
    '--max-turns', '48',
    '--dangerously-skip-permissions',
  ];
  const idleMs = Math.max(30_000, Math.round(Number(process.env.SKILL_CLAUDE_IDLE_MS) || 180_000));
  const totalMs = Math.max(idleMs, Math.round(Number(process.env.SKILL_CLAUDE_TIMEOUT_MS) || 600_000));
  const env = { ...process.env, PATH: await executableSearchPath() };

  return await new Promise<VisionRun>((resolve) => {
    const child = spawn(bin, args, { cwd: appRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let pending = '';
    let reply = '';
    let model: string | undefined;
    let done = false;
    let idleKilled = false;
    let totalKilled = false;
    /** Last time the CLI produced any byte; the idle watchdog measures silence from here. */
    let lastActivityAt = Date.now();
    const toolUse = new Map<string, { name: string; filePath?: string }>();
    const readFiles = new Set<string>();
    let toolCalls = 0;
    const framesPrefix = `${input.framesDir.split(path.sep).join('/')}/`;

    const finish = (ok: boolean, reason: string) => {
      if (done) return;
      done = true;
      clearTimeout(totalTimer);
      clearInterval(idleTimer);
      resolve({
        ok,
        reason,
        reply: reply.trim(),
        bin,
        model,
        durationMs: Date.now() - startedAt,
        framesRead: readFiles.size,
        toolCalls,
        warnings,
      });
    };

    const kill = (why: 'idle' | 'total') => {
      if (done) return;
      if (why === 'idle') {
        if (idleKilled) return;
        idleKilled = true;
      } else {
        if (totalKilled) return;
        totalKilled = true;
      }
      child.kill('SIGTERM');
      setTimeout(() => { if (!done) child.kill('SIGKILL'); }, 4_000).unref?.();
    };

    const swallow = (event: any) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'system' && event.subtype === 'init' && typeof event.model === 'string') {
        model = event.model.trim() || undefined;
      }
      if (event.type === 'system' && Array.isArray(event.mcp_server_errors) && event.mcp_server_errors.length) {
        warnings.push('MCP server diabaikan; analisis frame tidak butuh MCP.');
      }
      const content = event.message?.content;
      if (Array.isArray(content)) {
        for (const item of content) {
          if (!item || typeof item !== 'object') continue;
          if (item.type === 'tool_use') {
            toolCalls += 1;
            const filePath = typeof item.input?.file_path === 'string'
              ? item.input.file_path
              : typeof item.input?.path === 'string' ? item.input.path : undefined;
            toolUse.set(String(item.id), { name: String(item.name || ''), filePath });
          } else if (item.type === 'tool_result') {
            const use = toolUse.get(String(item.tool_use_id));
            if (!use || use.name !== 'Read' || !use.filePath || item.is_error === true) continue;
            const normalized = use.filePath.split(path.sep).join('/');
            if (normalized === input.framesDir || normalized.startsWith(framesPrefix)) readFiles.add(normalized);
          }
        }
      }
      if (event.type === 'result') {
        if (typeof event.result === 'string') reply = event.result;
        else if (typeof event.structured_output === 'object' && event.structured_output) reply = JSON.stringify(event.structured_output);
        if (event.is_error === true && !reply) warnings.push(String(event.subtype || 'result error'));
      }
    };

    const consume = (line: string) => {
      if (!line.trim()) return;
      try {
        swallow(JSON.parse(line));
      } catch {
        // Plain stdout noise is irrelevant for the analysis.
      }
    };

    child.stdout.on('data', (buffer: Buffer) => {
      const chunk = buffer.toString();
      lastActivityAt = Date.now();
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      lines.forEach(consume);
    });
    child.stderr.on('data', (buffer: Buffer) => {
      lastActivityAt = Date.now();
      stderr = `${stderr}${buffer.toString()}`.slice(-8_000);
    });
    child.on('error', (error) => {
      finish(false, `Gagal menjalankan Claude Code CLI (${bin}): ${error.message}. Periksa CLAUDE_BIN dan PATH server.`);
    });

    const totalTimer = setTimeout(() => kill('total'), totalMs);
    totalTimer.unref?.();
    // Poll the last-output timestamp: a run that keeps streaming frames may take as long as it needs.
    const idleTimer = setInterval(() => {
      if (done) return;
      if (Date.now() - startedAt >= totalMs) {
        kill('total');
        return;
      }
      if (Date.now() - lastActivityAt >= idleMs) kill('idle');
    }, Math.min(5_000, idleMs));
    idleTimer.unref?.();

    child.on('close', (code, signal) => {
      if (pending.trim()) consume(pending);
      const framesRead = readFiles.size;
      const tail = stderr.split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0, 400);
      if (totalKilled) {
        finish(false, `Analisis Claude Code timeout setelah ${Math.round((Date.now() - startedAt) / 1000)}s (batas SKILL_CLAUDE_TIMEOUT_MS). ${tail}`.trim());
        return;
      }
      if (idleKilled) {
        finish(false, `Claude Code tidak menghasilkan output selama ${Math.round(idleMs / 1000)}s (batas SKILL_CLAUDE_IDLE_MS); proses dihentikan. ${tail}`.trim());
        return;
      }
      if (code !== 0) {
        finish(false, `Claude Code CLI keluar dengan kode ${code ?? 'null'}${signal ? ` (${signal})` : ''}. ${tail || 'Tidak ada stderr.'}`);
        return;
      }
      if (!reply.trim()) {
        finish(false, 'Claude Code selesai tanpa jawaban JSON (tidak ada event `result`). Periksa batas turn atau model.');
        return;
      }
      if (input.frameFiles.length && framesRead === 0) {
        finish(false, 'Claude Code menjawab tanpa membaca satu pun frame referensi (README: analisis wajib berbasis gambar frame).');
        return;
      }
      finish(true, `Claude Code membaca ${framesRead} frame dalam ${Math.round((Date.now() - startedAt) / 1000)}s.`);
    });
  });
}

async function analyzeWithClaude(
  projectId: string,
  notes: ReferenceNotes,
  frames: FrameResult,
  heuristic: ReturnType<typeof heuristicAnalysis>,
  warnings: string[],
): Promise<{ vision: VisionAnalysis; agent: NonNullable<VideoStyleAnalysis['agent']> } | null> {
  if (!frames.frames.length) {
    warnings.push('Tidak ada frame yang berhasil diekstrak; Claude Code tidak bisa membaca visual referensi.');
    return null;
  }
  const run = await runClaudeVision({
    notes,
    frameFiles: frames.absoluteFrames,
    framesDir: projectFrameDir(projectId),
  });
  warnings.push(...run.warnings);
  if (!run.ok) {
    warnings.push(`Analisis visual Claude Code gagal: ${run.reason}`);
    return null;
  }
  const json = extractJsonObject(run.reply);
  if (!json) {
    warnings.push('Jawaban Claude Code tidak berisi JSON yang bisa diparsing; memakai fallback.');
    return null;
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(json) as Record<string, unknown>;
  } catch (error) {
    warnings.push(`JSON Claude Code tidak valid (${error instanceof Error ? error.message : String(error)}); memakai fallback.`);
    return null;
  }
  const vision = toVisionAnalysis(parsed, heuristic);
  if (!vision) {
    warnings.push('JSON Claude Code tidak berisi field analisis yang dikenali; memakai fallback.');
    return null;
  }
  return {
    vision,
    agent: { bin: run.bin, model: run.model, durationMs: run.durationMs, framesRead: run.framesRead, toolCalls: run.toolCalls },
  };
}

function projectFrameDir(projectId: string): string {
  return projectFilePath(projectId, 'reference/frames');
}

/** Kept as a secondary path: the local OpenAI key is no longer required for a visual analysis. */
async function analyzeWithOpenAI(
  notes: ReferenceNotes,
  framePaths: string[],
  heuristic: ReturnType<typeof heuristicAnalysis>,
  warnings: string[],
): Promise<VisionAnalysis | null> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return null;

  const model = process.env.SKILL_VISION_MODEL?.trim() || 'gpt-4o-mini';
  const buffers: Uint8Array[] = [];
  for (const file of framePaths.slice(0, MAX_OPENAI_FRAMES)) {
    const buffer: Uint8Array | null = await fs.readFile(file).catch(() => null);
    if (buffer?.length) buffers.push(buffer);
  }
  const prompt = [
    'Analisis video referensi untuk gaya editing short-form. Jawab HANYA JSON valid dengan bentuk:',
    '{"pacing":{"label":"...","note":"..."},"beatSeconds":2.4,"transition":"...","motionGraphics":["..."],"cartoonStyle":"...","narrationTone":"...","layoutCues":["..."],"typography":"...","palette":["#rrggbb"],"antiMonotony":["..."],"summary":"..."}',
    'Isi dalam Bahasa Indonesia, ringkas dan operasional (langsung bisa dipakai sebagai aturan editing).',
    `Metadata: file=${notes.filename}; durasi=${notes.durationSec.toFixed(2)}s; orientasi=${notes.orientation}; cut=${notes.estimatedCuts}; tempo=${notes.cutPacing}; hook=${notes.hookStyle}; caption=${notes.captionStyle}; hasAudio=${String(notes.hasAudio ?? 'unknown')}.`,
    buffers.length
      ? `Lampiran: ${buffers.length} frame contoh dari video (urutan waktu). Analisis komposisi, jenis motion graphic/teks, gaya animasi kartun, tone narasi/VO, dan layout/visual cue.`
      : 'Tidak ada frame terlampir: simpulkan dari metadata dan tandai ketidakpastian pada summary.',
  ].join('\n');

  const content: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
  for (const buffer of buffers) {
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
    const raw = String(data.choices?.[0]?.message?.content || '');
    const json = extractJsonObject(raw);
    if (!json) throw new Error('respons tidak berisi JSON');
    const vision = toVisionAnalysis(JSON.parse(json) as Record<string, unknown>, heuristic);
    if (!vision) throw new Error('respons tidak berisi field analisis yang dikenali');
    return vision;
  } catch (error) {
    warnings.push(`Fallback vision OpenAI gagal (${error instanceof Error ? error.message : String(error)}); memakai heuristik metadata.`);
    return null;
  }
}

/**
 * The rule that is injected into every generation. It is written in this project's Remotion words
 * (preset names, cartoon characters, y-lanes) so the learned look cannot drift into vague prose.
 */
function skillRule(analysis: VideoStyleAnalysis): string {
  const cadence = analysis.beatSeconds.toFixed(1);
  const critical = [
    `Terapkan gaya editing dari video referensi "${analysis.filename}" (${analysis.durationSec ? `${analysis.durationSec.toFixed(1)} detik` : 'durasi tidak terdeteksi'}, ${analysis.orientation})${analysis.source === 'claude' ? ', dibaca langsung oleh Claude Code dari frame hasil ffmpeg' : ''}.`,
    `Ritme: ${analysis.pacing.label} (~${Math.round(analysis.pacing.cutsPerMinute)} perubahan visual/menit). ${analysis.pacing.note}`,
    `Buka layer overlay baru kira-kira setiap ${cadence} detik; maksimal 3 layer aktif bersamaan dan tidak ada frame yang diam tanpa gerakan.`,
    '',
    'Petakan ke komponen Remotion proyek ini, jangan memakai istilah bebas:',
    `- add_motion_graphic preset hanya: ${motionPresets.join(', ')}.`,
    `- add_cartoon_animation: karakter ${cartoonCharacters.join('/')}; pose ${cartoonPoses.join('/')}; ekspresi ${cartoonExpressions.join('/')}; efek ${cartoonEffects.join('/')}.`,
    '- Lane 1080x1920: progress y 7; headline y 18–32; steps y 46; highlight/kinetic/emphasis y 52–68; kartun x 68–80 y 46–58 scale 0.5–0.7; caption y 76–96 milik track caption, jadi tidak ada teks lain di bawah y 72.',
    '- Teks selalu 2–6 kata, satu ide per beat, dan tidak pernah dua elemen di lane yang sama pada saat yang sama.',
    '',
    'Anti-monoton (wajib):',
    ...analysis.antiMonotony.map((rule) => `- ${rule}`),
    '',
    'Kunci konten: tiru gaya, ritme, layout dan geraknya saja. Jangan pernah memakai kalimat, contoh, merek atau topik dari video referensi; semua copy diambil dari brief pengguna atau naskah voice-over.',
    '',
  ];
  const detail = [
    `Motion graphic referensi: ${analysis.motionGraphics.join('; ')}.`,
    `Animasi kartun: ${analysis.cartoonStyle}`,
    `Narasi / Voice Over: ${analysis.narrationTone}`,
    analysis.transition ? `Transisi: ${analysis.transition}` : '',
    `Layout & visual cue: ${analysis.layoutCues.join('; ')}.`,
    analysis.typography ? `Tipografi/caption: ${analysis.typography}.` : '',
    analysis.palette.length ? `Palet aksen: ${analysis.palette.join(' ')}.` : '',
    'Opsi 1 lebih rapi dan informatif; Opsi 2 lebih cepat dan punchy, tetapi keduanya memakai ritme referensi di atas.',
  ].filter(Boolean);

  const shorten = (line: string, max: number) => (line.length <= max ? line : `${line.slice(0, max).replace(/[\s,;]+\S*$/, '')}…`);
  let rule = [...critical, ...detail].join('\n');
  if (rule.length > 4000) {
    // Critical rules come first, so only the observations are trimmed to fit the skill limit.
    rule = [...critical, ...detail.map((line) => shorten(line, 220))].join('\n');
  }
  return shorten(rule, 4000);
}

function skillName(analysis: VideoStyleAnalysis): string {
  const base = analysis.filename.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Referensi';
  return `Gaya Referensi · ${base}`.slice(0, 70);
}

function skillSlug(analysis: VideoStyleAnalysis): string {
  const base = analysis.filename
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'referensi';
  return `ref-${base}`;
}

function frontmatterValue(value: string, max = 500): string {
  // YAML double-quoted scalar: colours (#) and colons stay intact, quotes/backslashes escaped.
  const text = value.replace(/\s+/g, ' ').trim().slice(0, max).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${text}"`;
}

/** Markdown contract written next to the skill so Claude Code can load the same rules directly. */
function skillMarkdown(analysis: VideoStyleAnalysis, slug: string): string {
  const cadence = analysis.beatSeconds.toFixed(1);
  const lines = [
    '---',
    `name: ${slug}`,
    `description: ${frontmatterValue(analysis.summary, 700)}`,
    '---',
    '',
    `# ${skillName(analysis)}`,
    '',
    `Dibuat otomatis ${analysis.analyzedAt} dari \`${analysis.referencePath}\` dengan sumber analisis **${analysis.source}**` +
      `${analysis.agent ? ` (model \`${analysis.agent.model || 'claude'}\`, ${analysis.agent.framesRead} frame dibaca dalam ${(analysis.agent.durationMs / 1000).toFixed(1)}s)` : ''}.`,
    '',
    '## 1. Fakta referensi',
    '',
    `- File: \`${analysis.filename}\` (${analysis.durationSec ? `${analysis.durationSec.toFixed(2)}s` : 'durasi tidak terdeteksi'})`,
    `- Orientasi: ${analysis.orientation}`,
    `- Audio: ${analysis.hasAudio === undefined ? 'tidak diketahui' : analysis.hasAudio ? 'ada (narasi/VO)' : 'tidak ada'}`,
    `- Tempo: ${analysis.pacing.label} · ~${Math.round(analysis.pacing.cutsPerMinute)} perubahan visual/menit · beat ≈ ${cadence}s`,
    '',
    '## 2. Bahasa visual (dibaca dari frame, bukan metadata)',
    '',
    `**Motion graphic:** ${analysis.motionGraphics.map((item) => `\n- ${item}`).join('')}`,
    '',
    `**Kartun:** ${analysis.cartoonStyle}`,
    '',
    `**Transisi:** ${analysis.transition || 'tidak dianalisis'}`,
    '',
    `**Tipografi:** ${analysis.typography || 'mengikuti gaya caption referensi'}`,
    '',
    `**Palet:** ${analysis.palette.join(' · ') || 'tidak terdeteksi'}`,
    '',
    `**Layout:** ${analysis.layoutCues.map((item) => `\n- ${item}`).join('')}`,
    '',
    `**Narasi / VO:** ${analysis.narrationTone}`,
    '',
    '## 3. Pemetaan ke Remotion proyek ini',
    '',
    '| Kebutuhan | Komponen | Batas |',
    '| --- | --- | --- |',
    '| Teks utama, callout, kinetic, highlight, steps, wipe, zoom, sticker, backdrop | `remotion/motion/MotionGraphic.tsx` via `add_motion_graphic` | preset hanya: ' + motionPresets.join(', ') + ' |',
    `| Karakter, prop, efek komik, popup | \`remotion/motion/Cartoon.tsx\` via \`add_cartoon_animation\` | karakter ${cartoonCharacters.join('/')}; pose ${cartoonPoses.join('/')}; ekspresi ${cartoonExpressions.join('/')}; efek ${cartoonEffects.join('/')} |`,
    '| Caption & progress bar atas | `remotion/TimelineComposition.tsx` (`Caption`, `TopProgress`) | caption otomatis 3–5 kata, tidak perlu overlay teks di area itu |',
    '',
    'Lane vertikal 1080x1920 yang dipakai `lib/overlays.ts`:',
    '',
    '| Layer | Lane |',
    '| --- | --- |',
    '| progress | y 7 |',
    '| headline (title/hook) | y 18–32 |',
    '| steps (poin 1/2/3) | y 46 |',
    '| emphasis (highlight/kinetic/callout) | y 52–68 |',
    '| kartun | x 68–80, y 46–58, scale 0.5–0.7 |',
    '| caption (milik komposisi) | y 76–96 |',
    '',
    `Buka layer baru tiap **${cadence}s**, maksimal **3 layer** aktif bersamaan, dan tidak ada dua elemen di lane yang sama pada frame yang sama.`,
    '',
    '## 4. Aturan anti-monoton',
    '',
    ...analysis.antiMonotony.map((rule) => `- ${rule}`),
    '',
    '## 5. Checklist QA',
    '',
    '- [ ] Setiap beat punya satu perubahan visual; tidak ada rentang > 2× beat tanpa gerakan.',
    '- [ ] Preset berganti antar beat, tidak ada preset yang sama dua kali berturut-turut.',
    '- [ ] Tidak ada teks di bawah y 72 selain caption, dan tidak ada elemen di lane yang sama yang bertumpuk.',
    '- [ ] Jumlah layer aktif ≤ 3 pada setiap frame.',
    '- [ ] Semua copy berasal dari brief/voice-over, nol kata dari video referensi.',
    '- [ ] Opsi 1 dan Opsi 2 sama-sama mengikuti ritme referensi, hanya beda intensitas.',
    '',
    '## 6. Cara memakai',
    '',
    '1. Panel **Referensi → Analisis & Buat Skill** (atau `POST /api/projects/:id/reference/skill`) menghasilkan skill ini dan mengaktifkannya otomatis.',
    '2. Skill tersimpan di `<PROJECTS_ROOT>/skills.json` dan file ini di `.claude/skills/' + slug + '/SKILL.md` (Claude Code membacanya sebagai skill lokal).',
    '3. Generate Opsi 1/Opsi 2 — aturan di atas masuk ke prompt AI Director dan ke kompilasi overlay lokal.',
    '',
    '## 7. Batasan',
    '',
    '- Analisis berbasis frame diam: motion halus, easing dan audio hanya bisa disimpulkan dari metadata dan urutan frame.',
    `- ${analysis.frames.length} frame + 1 contact sheet yang dibaca; detail mikro (mis. berat stroke font) bersifat perkiraan.`,
    '',
    '## 8. Frame yang dianalisis',
    '',
    ...analysis.frames.map((file, index) => `- \`${file}\`${index === 0 ? ' (awal)' : ''}`),
  ];
  return `${lines.join('\n')}\n`;
}

/** Write `.claude/skills/<slug>/SKILL.md` so Claude Code and the repo share one contract. */
async function writeSkillFile(analysis: VideoStyleAnalysis): Promise<string> {
  const appRoot = process.env.APP_ROOT || process.cwd();
  const slug = skillSlug(analysis);
  const directory = path.join(appRoot, '.claude', 'skills', slug);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, 'SKILL.md');
  await fs.writeFile(file, skillMarkdown(analysis, slug));
  return file;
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

function frameUrl(projectId: string, file: string): string {
  return `/media/${encodeURIComponent(projectId)}/${file.split('/').map(encodeURIComponent).join('/')}`;
}

/** Full analysis: frames → Claude Code vision → Remotion-aligned skill + SKILL.md. */
export async function analyzeVideoToSkill(projectId: string, requestedPath?: string): Promise<VideoToSkillResult> {
  const reference = await resolveReference(projectId, requestedPath);
  const heuristic = heuristicAnalysis(reference);
  publish(projectId, 'skill-progress', { stage: 'frames', message: `Mengekstrak ${FRAME_COUNT} frame + contact sheet via ffmpeg…` });
  const frames = await extractFrames(projectId, reference);
  const warnings: string[] = [...frames.warnings, ...reference.warnings];

  publish(projectId, 'skill-progress', {
    stage: 'vision',
    message: frames.frames.length
      ? `Claude Code membaca ${frames.frames.length} frame referensi…`
      : 'Frame tidak tersedia; memakai fallback metadata.',
  });

  const claude = await analyzeWithClaude(projectId, reference, frames, heuristic, warnings);
  let vision: VisionAnalysis | null = claude?.vision || null;
  let source: VideoStyleAnalysis['source'] = claude ? 'claude' : 'heuristic';
  let framesRead = claude?.agent.framesRead;
  if (!vision) {
    // Secondary path only: a configured OpenAI key can still describe the stills.
    vision = await analyzeWithOpenAI(reference, frames.absoluteFrames, heuristic, warnings);
    if (vision) {
      source = 'openai';
      framesRead = Math.min(frames.frames.length, MAX_OPENAI_FRAMES);
    }
  }
  if (!vision) {
    warnings.push(
      frames.frames.length
        ? 'Tidak ada model visual yang berhasil; skill disusun dari metadata saja. Periksa Claude Code (CLAUDE_BIN / login) lalu ulangi.'
        : 'Tidak ada frame yang bisa dianalisis; hasil skill memakai metadata durasi/orientasi/cut saja.',
    );
  }

  const analysis: VideoStyleAnalysis = {
    ...heuristic,
    ...(vision || {}),
    source,
    framesRead,
    frames: frames.frames,
    frameUrls: frames.frames.map((file) => frameUrl(projectId, file)),
    contactSheet: frames.contactSheet,
    contactSheetUrl: frames.contactSheet ? frameUrl(projectId, frames.contactSheet) : undefined,
    agent: claude?.agent,
    warnings: [...new Set(warnings)],
    analyzedAt: new Date().toISOString(),
  };

  const skill = await saveSkill(analysis);
  const skillFile = await writeSkillFile(analysis);
  publish(projectId, 'skill-progress', {
    stage: 'done',
    message: `Skill "${skill.name}" dibuat dari ${source === 'claude' ? `${framesRead || 0} frame (Claude Code)` : source} dan diaktifkan.`,
  });
  return { analysis, skill, reference, skillFile };
}

/* ------------------------------------------------------------------------------------------------
 * Background run: a multi-minute Claude Code analysis must not be tied to one HTTP request (the
 * reverse proxy would cut it at 60s). The route returns 202 and the editor polls this snapshot.
 * ---------------------------------------------------------------------------------------------- */

type SkillRun = { startedAt: number; promise: Promise<void> };
const runStore = globalThis as typeof globalThis & { __skillRuns?: Map<string, SkillRun> };
const activeRuns = () => (runStore.__skillRuns ||= new Map<string, SkillRun>());

export function isSkillRunActive(projectId: string): boolean {
  return activeRuns().has(projectId);
}

export async function readSkillRun(projectId: string): Promise<SkillRunSnapshot | null> {
  const stored = await readProjectJson<SkillRunSnapshot | null>(projectId, ANALYSIS_FILE, null);
  if (!stored) return null;
  return { ...stored, running: isSkillRunActive(projectId) };
}

async function writeSnapshot(projectId: string, snapshot: SkillRunSnapshot) {
  await writeProjectJson(projectId, ANALYSIS_FILE, snapshot);
}

/** Start one analysis per project. Returns false when a run is already in flight. */
export function startSkillRun(projectId: string, requestedPath?: string): boolean {
  const runs = activeRuns();
  if (runs.has(projectId)) return false;
  const startedAt = new Date().toISOString();
  publish(projectId, 'skill-progress', { stage: 'started', message: 'Video → Skill: menganalisis referensi…' });
  const promise = (async () => {
    try {
      await writeSnapshot(projectId, { status: 'running', running: true, startedAt, updatedAt: startedAt, message: 'Mengekstrak frame & membaca visual…' });
      const result = await analyzeVideoToSkill(projectId, requestedPath);
      await writeSnapshot(projectId, {
        status: 'done',
        running: false,
        startedAt,
        updatedAt: new Date().toISOString(),
        analysis: result.analysis,
        skill: result.skill,
        reference: result.reference,
        skillFile: result.skillFile,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      publish(projectId, 'skill-progress', { stage: 'error', message: `Video → Skill gagal: ${message}` });
      await writeSnapshot(projectId, {
        status: 'error',
        running: false,
        startedAt,
        updatedAt: new Date().toISOString(),
        error: message,
      }).catch(() => {});
    } finally {
      runs.delete(projectId);
    }
  })();
  runs.set(projectId, { startedAt: Date.now(), promise });
  return true;
}

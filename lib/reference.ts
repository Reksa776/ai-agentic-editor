import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpeg from 'fluent-ffmpeg';
import { projectFilePath, readProjectJson, writeProjectJson } from './projects';
import { resolveFfmpegTools } from './executables';

export type ReferenceNotes = {
  filename: string;
  path: string;
  previewUrl: string;
  thumbUrl?: string;
  durationSec: number;
  width: number;
  height: number;
  /** Whether the reference has an audio stream; used by the Video → Skill analyzer for narration tone. */
  hasAudio?: boolean;
  orientation: 'vertical' | 'horizontal' | 'square';
  estimatedCuts: number;
  cutPacing: string;
  hookStyle: string;
  captionStyle: string;
  warnings: string[];
  analyzedAt: string;
};

const probeMetadata = (file: string) =>
  new Promise<ffmpeg.FfprobeData>((resolve, reject) => {
    ffmpeg.ffprobe(file, (error, data) => (error ? reject(error) : resolve(data)));
  });

/** Count visually distinct scene cuts in the first two minutes. Best effort only. */
function countSceneCuts(ffmpegPath: string, file: string): Promise<{ cuts: number; firstCut?: number }> {
  return new Promise((resolve) => {
    const child = spawn(ffmpegPath, [
      '-hide_banner', '-nostats', '-i', file, '-t', '120',
      '-vf', "select='gt(scene,0.3)',metadata=print", '-an', '-f', 'null', '-',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    child.stderr.on('data', (buffer: Buffer) => { stderr = `${stderr}${buffer.toString()}`.slice(-200_000); });
    child.on('error', () => { clearTimeout(timer); resolve({ cuts: 0 }); });
    child.on('close', () => {
      clearTimeout(timer);
      const times = [...stderr.matchAll(/pts_time:([0-9.]+)/g)].map((match) => Number(match[1])).filter(Number.isFinite);
      resolve({ cuts: times.length, firstCut: times.length ? Math.min(...times) : undefined });
    });
  });
}

export async function analyzeReference(projectId: string, relativePath: string): Promise<ReferenceNotes> {
  const file = projectFilePath(projectId, relativePath);
  const warnings: string[] = [];
  let durationSec = 0;
  let width = 0;
  let height = 0;
  let hasAudio: boolean | undefined;
  let estimatedCuts = 0;
  let firstCut: number | undefined;
  let ffmpegPath: string | undefined;

  try {
    const tools = await resolveFfmpegTools();
    ffmpegPath = tools.ffmpeg;
    ffmpeg.setFfmpegPath(tools.ffmpeg);
    ffmpeg.setFfprobePath(tools.ffprobe);
    const probe = await probeMetadata(file);
    durationSec = Number(probe.format.duration || 0);
    const video = probe.streams.find((stream) => stream.codec_type === 'video');
    width = Number(video?.width || 0);
    height = Number(video?.height || 0);
    hasAudio = probe.streams.some((stream) => stream.codec_type === 'audio');
    const scene = await countSceneCuts(tools.ffmpeg, file);
    estimatedCuts = scene.cuts;
    firstCut = scene.firstCut;
  } catch (error) {
    warnings.push(`Metadata/cut analysis unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }

  const analyzedSeconds = Math.min(durationSec || 0, 120);
  const cutsPerMinute = analyzedSeconds > 0 ? estimatedCuts / (analyzedSeconds / 60) : 0;
  const cutPacing = durationSec <= 0
    ? 'Unknown (media metadata unavailable)'
    : cutsPerMinute >= 40 ? `Very fast · ~${Math.round(cutsPerMinute)} cuts/min`
    : cutsPerMinute >= 20 ? `Fast · ~${Math.round(cutsPerMinute)} cuts/min`
    : cutsPerMinute >= 8 ? `Medium · ~${Math.round(cutsPerMinute)} cuts/min`
    : `Slow / long takes · ~${Math.round(cutsPerMinute)} cuts/min`;
  const hookStyle = durationSec > 0 && durationSec <= 20
    ? 'Short-form hook in the first seconds — match the opening beat in the first clip.'
    : firstCut !== undefined && firstCut <= 3
      ? `Immediate visual hook (first cut at ${firstCut.toFixed(1)}s).`
      : 'Single continuous opening — build the hook with a caption or punch-in.';
  const orientation = height > width ? 'vertical' : width > height ? 'horizontal' : 'square';
  const captionStyle = orientation === 'vertical'
    ? 'Bold, centered, word-highlight captions (Hormozi style).'
    : 'Minimal lower-third captions with generous safe margins.';

  let thumbUrl: string | undefined;
  if (ffmpegPath) {
    const thumbRelative = `reference/thumb-${Date.now()}.jpg`;
    const thumbFile = projectFilePath(projectId, thumbRelative);
    try {
      await new Promise<void>((resolve, reject) => {
        ffmpeg(file).screenshots({ timestamps: ['00:00:01.000'], filename: path.basename(thumbFile), folder: path.dirname(thumbFile), size: '540x960' })
          .on('end', () => resolve())
          .on('error', reject);
      });
      thumbUrl = `/media/${projectId}/${thumbRelative.split('/').map(encodeURIComponent).join('/')}`;
    } catch {
      warnings.push('Thumbnail could not be generated.');
    }
  }

  const notes: ReferenceNotes = {
    filename: path.basename(relativePath),
    path: relativePath,
    previewUrl: `/media/${projectId}/${relativePath.split('/').map(encodeURIComponent).join('/')}`,
    thumbUrl,
    durationSec,
    width,
    height,
    ...(hasAudio === undefined ? {} : { hasAudio }),
    orientation,
    estimatedCuts,
    cutPacing,
    hookStyle,
    captionStyle,
    warnings,
    analyzedAt: new Date().toISOString(),
  };
  await writeProjectJson(projectId, 'reference.json', notes);
  return notes;
}

export async function readReference(projectId: string): Promise<ReferenceNotes | null> {
  return readProjectJson<ReferenceNotes | null>(projectId, 'reference.json', null);
}

export async function removeReferenceFiles(projectId: string) {
  const directory = projectFilePath(projectId, 'reference');
  await fs.rm(directory, { recursive: true, force: true });
  await fs.rm(projectFilePath(projectId, 'reference.json'), { force: true });
}

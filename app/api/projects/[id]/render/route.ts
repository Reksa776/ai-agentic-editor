import { NextRequest } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { readTimeline, projectDir } from '@/lib/projects';
import { mediaAccessToken } from '@/lib/media-token';
import { readOptions } from '@/lib/options';
import { publish } from '@/lib/events';
import type { Timeline } from '@/types/timeline';

export const runtime = 'nodejs';
export const maxDuration = 900;

const jobs = new Map<string, Promise<void>>();
let serveUrlPromise: Promise<string> | null = null;

async function getServeUrl(projectId: string) {
  if (!serveUrlPromise) {
    serveUrlPromise = bundle({
      entryPoint: path.resolve(process.cwd(), 'remotion/index.ts'),
      onProgress: (progress) => publish(projectId, 'render-progress', { percent: Math.min(10, Math.round(progress / 10)), status: 'Bundling Remotion composition' }),
    }).catch((error) => {
      serveUrlPromise = null;
      throw error;
    });
  }
  return serveUrlPromise;
}

function outputPath(projectId: string, optionId?: string) {
  return optionId ? path.join(projectDir(projectId), 'outputs', `${optionId}.mp4`) : path.join(projectDir(projectId), 'output.mp4');
}

async function resolveTimeline(projectId: string, optionId?: string): Promise<Timeline> {
  if (!optionId) return readTimeline(projectId);
  const state = await readOptions(projectId);
  const option = state.options.find((candidate) => candidate.id === optionId);
  if (!option) throw new Error(`Option ${optionId} does not exist.`);
  return option.timeline;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: { optionId?: unknown } = {};
  try {
    body = await req.json().catch(() => ({}));
  } catch {
    body = {};
  }
  const optionId = typeof body.optionId === 'string' && /^[\w-]+$/.test(body.optionId) ? body.optionId : undefined;
  const jobKey = optionId ? `${id}:${optionId}` : id;
  if (jobs.has(jobKey)) return Response.json({ error: 'A render is already running for this project' }, { status: 409 });

  let temporaryOutput: string | undefined;
  const job = (async () => {
    const timeline = await resolveTimeline(id, optionId);
    // Motion-graphic/cartoon-only options are valid (footage is optional) and render over the backdrop.
    if (!timeline.tracks.video.length && !timeline.tracks.motionGraphics.length && !timeline.tracks.cartoons.length) {
      throw new Error('Timeline has no video, motion graphic or cartoon clips');
    }
    const output = outputPath(id, optionId);
    await fs.mkdir(path.dirname(output), { recursive: true });
    temporaryOutput = path.join(path.dirname(output), `.render-${randomUUID()}.mp4`);
    publish(id, 'render-progress', { percent: 0, status: 'Bundling Remotion composition', optionId });

    const serveUrl = await getServeUrl(id);
    // The renderer's headless browser has no session cookie, so media URLs are signed with the
    // internal token instead of relying on the editor login (previously `401 UNAUTHENTICATED`).
    const inputProps = {
      timeline,
      mediaBaseUrl: (process.env.APP_PUBLIC_URL || 'http://127.0.0.1:3000').replace(/\/$/, ''),
      mediaToken: await mediaAccessToken(),
    };
    const browserExecutable = process.env.REMOTION_CHROME_EXECUTABLE;
    const composition = await selectComposition({ serveUrl, id: 'Timeline', inputProps, ...(browserExecutable ? { browserExecutable } : {}) });
    publish(id, 'render-progress', { percent: 1, status: 'Rendering MP4', optionId });

    let lastPercent = -1;
    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      outputLocation: temporaryOutput,
      inputProps,
      pixelFormat: 'yuv420p',
      ...(browserExecutable ? { browserExecutable } : {}),
      onProgress: ({ progress }) => {
        const percent = 10 + Math.round(progress * 90);
        if (percent !== lastPercent) {
          lastPercent = percent;
          publish(id, 'render-progress', { percent, status: 'Rendering MP4', optionId });
        }
      },
    });
    await fs.rename(temporaryOutput, output);
    temporaryOutput = undefined;
    const stat = await fs.stat(output);
    publish(id, 'render-complete', {
      projectId: id,
      optionId,
      filename: path.basename(output),
      size: stat.size,
      downloadUrl: `/api/projects/${id}/render${optionId ? `?optionId=${optionId}` : ''}`,
    });
  })();
  jobs.set(jobKey, job);

  try {
    await job;
    return Response.json({ ok: true, optionId, downloadUrl: `/api/projects/${id}/render${optionId ? `?optionId=${optionId}` : ''}` });
  } catch (error) {
    if (temporaryOutput) await fs.rm(temporaryOutput, { force: true }).catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    publish(id, 'render-error', { error: message, optionId });
    return Response.json({ error: message }, { status: 500 });
  } finally {
    jobs.delete(jobKey);
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const requested = new URL(req.url).searchParams.get('optionId');
  const optionId = requested && /^[\w-]+$/.test(requested) ? requested : undefined;
  try {
    const file = outputPath(id, optionId);
    const stat = await fs.stat(file);
    const stream = (await import('node:fs')).createReadStream(file);
    return new Response(stream as any, {
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(stat.size),
        'Content-Disposition': `attachment; filename="${optionId ? optionId : 'output'}.mp4"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return Response.json({ error: 'Rendered output not found' }, { status: 404 });
  }
}

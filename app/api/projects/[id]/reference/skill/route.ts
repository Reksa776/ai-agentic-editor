import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { readReference } from '@/lib/reference';
import { isSkillRunActive, readSkillRun, startSkillRun } from '@/lib/video-skill';

export const runtime = 'nodejs';
export const maxDuration = 600;

/**
 * Analyze a reference video with Claude Code (it reads ffmpeg-extracted frames) and save the learned
 * style as a reusable skill + `.claude/skills/<slug>/SKILL.md`.
 *
 * The analysis takes minutes, so it runs as a background job: `POST` returns 202 immediately and the
 * editor polls `GET` (a synchronous response would be cut by the reverse proxy's 60s timeout).
 *
 * Body: `{ path?: string }` — omit it to analyze the uploaded reference, or pass any project-relative
 * video path (e.g. `sources/clip.mp4`) to learn from that footage.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }

  let body: { path?: unknown } = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') body = parsed as { path?: unknown };
  } catch {
    // An empty body means "use the uploaded reference".
  }

  const relativePath = typeof body.path === 'string' && body.path.trim() ? body.path.trim() : undefined;
  if (!relativePath) {
    const reference = await readReference(id).catch(() => null);
    if (!reference?.path) {
      return Response.json(
        { error: 'Belum ada video referensi. Upload video referensi atau pilih footage project untuk dianalisis.' },
        { status: 400 },
      );
    }
  }

  if (isSkillRunActive(id)) {
    return Response.json({ started: false, running: true, status: 'running' }, { status: 202 });
  }
  startSkillRun(id, relativePath);
  return Response.json({ started: true, running: true, status: 'running' }, { status: 202 });
}

/** Poll the background analysis: frames read, current stage, final analysis/skill or the error. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  const snapshot = await readSkillRun(id);
  if (!snapshot) return Response.json({ status: 'idle', running: false });
  return Response.json(snapshot);
}

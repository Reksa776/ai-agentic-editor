import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { analyzeVideoToSkill } from '@/lib/video-skill';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Analyze a reference video and save the learned style as a reusable skill.
 * Body: `{ path?: string }` — omit it to analyze the uploaded reference, or pass any
 * project-relative video path (e.g. `sources/clip.mp4`) to learn from that footage.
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
  try {
    const result = await analyzeVideoToSkill(id, relativePath);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /belum ada video referensi|invalid|path must|not found|tidak ditemukan|enoent/i.test(message) ? 400 : 422;
    return Response.json({ error: message }, { status });
  }
}

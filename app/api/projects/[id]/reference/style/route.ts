import { NextRequest } from 'next/server';
import { readStyleRun, startStyleRun } from '@/lib/editor-brain-style';
import { projectDir } from '@/lib/projects';
import { readReference } from '@/lib/reference';

export const runtime = 'nodejs';

/** Train an Editor Brain style from the uploaded reference. Runs in the background; poll with GET. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  const body = (await req.json().catch(() => ({}))) as { sample?: unknown };
  const sample = typeof body.sample === 'string' && body.sample ? body.sample : undefined;
  if (!(await readReference(id).catch(() => null))?.path) {
    return Response.json({ error: 'Upload video referensi dulu.' }, { status: 400 });
  }
  if (!startStyleRun(id, sample)) {
    return Response.json({ error: 'Masih ada gaya lain yang sedang dibuat. Tunggu selesai.' }, { status: 409 });
  }
  return Response.json({ started: true }, { status: 202 });
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  return Response.json(await readStyleRun(id));
}

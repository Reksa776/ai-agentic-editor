import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { analyzeReference } from '@/lib/reference';
import { importFromServerPath, normalizeUploadKind } from '@/lib/uploads';

export const runtime = 'nodejs';
export const maxDuration = 900;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  let body: { path?: unknown; kind?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (typeof body.path !== 'string' || !body.path.trim()) {
    return Response.json({ error: 'path is required.' }, { status: 400 });
  }
  const kind = normalizeUploadKind(body.kind);
  try {
    const saved = await importFromServerPath(id, kind, body.path.trim());
    const reference = kind === 'reference' ? await analyzeReference(id, saved[0].relativePath).catch(() => null) : null;
    return Response.json({ ok: true, kind, saved, reference });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /not found|ENOENT/i.test(message) ? 404 : /not allowed|outside LOCAL_IMPORT_ROOTS/i.test(message) ? 403 : 422;
    return Response.json({ error: message }, { status });
  }
}

import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { analyzeReference } from '@/lib/reference';
import { normalizeUploadKind, saveUploadedFile } from '@/lib/uploads';

export const runtime = 'nodejs';
export const maxDuration = 900;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: 'Upload must be multipart/form-data.' }, { status: 400 });
  }

  const kind = normalizeUploadKind(form.get('kind'));
  const files = form.getAll('files').filter((entry): entry is File => typeof entry === 'object' && entry !== null && 'arrayBuffer' in entry);
  if (!files.length) return Response.json({ error: 'No files were uploaded.' }, { status: 400 });

  let declaredPaths: string[] = [];
  const rawPaths = form.get('paths');
  if (typeof rawPaths === 'string') {
    try {
      const parsed = JSON.parse(rawPaths);
      if (Array.isArray(parsed)) declaredPaths = parsed.map(String);
    } catch {
      declaredPaths = [];
    }
  }

  const saved: Array<{ relativePath: string; size: number }> = [];
  for (const [index, file] of files.entries()) {
    const relative = declaredPaths[index] || file.name;
    try {
      const result = await saveUploadedFile(id, kind, relative, new Uint8Array(await file.arrayBuffer()));
      saved.push({ relativePath: result.relativePath, size: result.size });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : String(error), saved }, { status: 422 });
    }
  }

  if (kind === 'reference') {
    try {
      const reference = await analyzeReference(id, saved[0].relativePath);
      return Response.json({ ok: true, kind, saved, reference });
    } catch (error) {
      return Response.json({ ok: true, kind, saved, reference: null, warning: error instanceof Error ? error.message : String(error) });
    }
  }
  return Response.json({ ok: true, kind, saved });
}

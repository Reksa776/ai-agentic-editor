import { NextRequest } from 'next/server';
import path from 'node:path';
import { projectDir } from '@/lib/projects';
import { analyzeReference } from '@/lib/reference';
import { MAX_UPLOAD_BYTES, normalizeUploadKind, saveUploadedFile } from '@/lib/uploads';

export const runtime = 'nodejs';
export const maxDuration = 900;

function filenameFromUrl(url: URL, contentType: string | null): string {
  const base = decodeURIComponent(path.basename(url.pathname)) || 'download';
  if (path.extname(base)) return base;
  if (contentType?.includes('video')) return `${base}.mp4`;
  if (contentType?.includes('audio')) return `${base}.mp3`;
  return `${base}.mp4`;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }

  let body: { url?: unknown; kind?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (typeof body.url !== 'string' || !body.url.trim()) {
    return Response.json({ error: 'url is required.' }, { status: 400 });
  }

  let url: URL;
  try {
    url = new URL(body.url.trim());
  } catch {
    return Response.json({ error: 'url must be a valid absolute URL.' }, { status: 400 });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Response.json({ error: 'Only http and https URLs are supported.' }, { status: 400 });
  }

  const kind = normalizeUploadKind(body.kind);
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  } catch (error) {
    return Response.json({ error: `Could not download URL: ${error instanceof Error ? error.message : String(error)}` }, { status: 502 });
  }
  if (!response.ok) {
    return Response.json({ error: `Download failed with HTTP ${response.status}.` }, { status: 502 });
  }
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > MAX_UPLOAD_BYTES) {
    return Response.json({ error: 'Remote file exceeds the configured upload limit.' }, { status: 413 });
  }
  const contentType = response.headers.get('content-type');
  if (contentType && !contentType.startsWith('video/') && !contentType.startsWith('audio/') && !contentType.includes('octet-stream')) {
    return Response.json({ error: `URL does not point to a media file (content-type: ${contentType}).` }, { status: 415 });
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    return Response.json({ error: 'Remote file exceeds the configured upload limit.' }, { status: 413 });
  }
  const filename = filenameFromUrl(url, contentType);
  try {
    const saved = await saveUploadedFile(id, kind, filename, bytes);
    const reference = kind === 'reference' ? await analyzeReference(id, saved.relativePath).catch(() => null) : null;
    return Response.json({ ok: true, kind, saved: [saved], reference });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 422 });
  }
}

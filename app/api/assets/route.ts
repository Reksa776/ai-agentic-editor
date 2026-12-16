import { NextRequest } from 'next/server';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importExternalAssets } from '@/lib/asset-import';
import { listRawAssets, readAssetManifest, RAW_ASSET_KINDS, type RawAssetKind } from '@/lib/assets';

export const runtime = 'nodejs';
export const maxDuration = 300;

const MAX_ASSET_BYTES = Number(process.env.MAX_ASSET_UPLOAD_BYTES || 50 * 1024 * 1024);

/** Search the shared asset library: `?kind=sfx&query=whoosh&limit=40`. */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const kind = params.get('kind');
  const manifest = await readAssetManifest();
  const query = (params.get('query') || '').toLowerCase().split(/\s+/).filter(Boolean);
  const limit = Math.min(200, Math.max(1, Number(params.get('limit')) || 40));
  const all = listRawAssets(manifest, kind && (RAW_ASSET_KINDS as readonly string[]).includes(kind) ? { kind: kind as RawAssetKind } : {})
    .filter((asset) => query.every((word) => [asset.id, asset.label, ...asset.tags].join(' ').toLowerCase().includes(word)));
  return Response.json({ total: manifest.assets.length, count: all.length, assets: all.slice(0, limit) });
}

/** Upload overlay/PNG/sticker/SFX files into the shared library (`files`, optional `tags` = "a,b"). */
export async function POST(req: NextRequest) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: 'Upload must be multipart/form-data.' }, { status: 400 });
  }
  const files = form.getAll('files').filter((entry): entry is File => typeof entry === 'object' && entry !== null && 'arrayBuffer' in entry);
  if (!files.length) return Response.json({ error: 'Tidak ada file yang diupload.' }, { status: 400 });
  const tagsRaw = form.get('tags');
  const tags = typeof tagsRaw === 'string' ? tagsRaw.split(',').map((tag) => tag.trim()).filter(Boolean) : [];

  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'asset-upload-'));
  try {
    const skipped: Array<{ file: string; reason: string }> = [];
    for (const file of files) {
      if (file.size > MAX_ASSET_BYTES) {
        skipped.push({ file: file.name, reason: `lebih dari ${Math.round(MAX_ASSET_BYTES / 1024 / 1024)} MB` });
        continue;
      }
      const safeName = path.basename(file.name).replace(/[^\w.\- ()]/g, '_') || 'asset';
      await fs.writeFile(path.join(staging, safeName), new Uint8Array(await file.arrayBuffer()));
    }
    const report = await importExternalAssets({ source: staging, move: true, tags: [...tags, 'upload'] });
    skipped.push(...report.skipped.map((entry) => ({ file: path.basename(entry.file), reason: entry.reason })));
    return Response.json({
      ok: true,
      imported: report.imported.map((entry) => ({ id: entry.asset.id, kind: entry.asset.kind, label: entry.asset.label, file: entry.file })),
      skipped,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { projectFilePath } from './projects';

/**
 * AI-painted 9:16 backdrop for the `image` preset (Gemini image model).
 *
 * Optional by design: without a key, or when the account has no image quota (HTTP 429 on the free
 * tier), the call fails with a short reason and the director falls back to the painted `scene`
 * preset. Results are cached per description, so a re-run does not pay twice.
 */
const DEFAULT_MODEL = 'gemini-3.1-flash-image';
const TIMEOUT_MS = 120_000;

function apiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
}

export async function generateBackdrop(projectId: string, description: string): Promise<{ assetFilename: string; cached: boolean; model: string }> {
  const key = apiKey();
  if (!key) throw new Error('generate_backdrop tidak tersedia: GEMINI_API_KEY belum diatur. Pakai preset scene.');
  const model = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_MODEL;
  const hash = createHash('sha1').update(`${model}|${description}`).digest('hex').slice(0, 12);
  const relative = `assets/generated/bg-${hash}.png`;
  const absolute = projectFilePath(projectId, relative);
  if (await fs.access(absolute).then(() => true, () => false)) return { assetFilename: relative, cached: true, model };

  const prompt = [
    'Vertical 9:16 full-bleed background plate for a narrated short video.',
    'No text, no letters, no watermark, no UI, no borders.',
    'Leave the top 15% and bottom 25% calm and darker so titles and captions stay readable.',
    `Scene: ${description}`,
  ].join(' ');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '9:16' } },
      }),
    });
  } finally {
    clearTimeout(timer);
  }
  const payload = await response.json().catch(() => null) as any;
  if (!response.ok) {
    const reason = payload?.error?.message ? String(payload.error.message).split('\n')[0].slice(0, 160) : `HTTP ${response.status}`;
    throw new Error(`generate_backdrop gagal (${response.status === 429 ? 'kuota gambar Gemini habis' : reason}). Pakai preset scene.`);
  }
  const part = payload?.candidates?.[0]?.content?.parts?.find((candidate: any) => candidate?.inlineData?.data);
  if (!part) throw new Error('generate_backdrop: model tidak mengembalikan gambar. Pakai preset scene.');
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, Buffer.from(part.inlineData.data, 'base64'));
  return { assetFilename: relative, cached: false, model };
}

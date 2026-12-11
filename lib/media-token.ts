// Internal media access token (edge + node compatible).
//
// The Remotion renderer drives a headless Chromium that fetches `http://127.0.0.1:3000/media/...`
// for footage, images and the voice-over mp3. That browser never carries the editor session cookie,
// so `middleware.ts` used to answer those requests with `401 UNAUTHENTICATED` and the render failed
// on every `/media/voiceover/*.mp3`. The render route now mints this token and passes it to the
// composition, which appends it to each asset URL (`?mediaToken=…`); middleware accepts `/media/*`
// only when that signature is valid.
//
// The token is a HMAC of a fixed label keyed by `MEDIA_TOKEN` (or `AUTH_SECRET`), so it is stable for
// the lifetime of the deployment and can be rotated by changing the secret. It grants read access to
// `/media/*` only — editor pages, API routes and everything else still require a session.

export const MEDIA_TOKEN_PARAM = 'mediaToken';

const TOKEN_LABEL = 'media-access-token';

const encoder = new TextEncoder();

function secret(): string {
  return process.env.MEDIA_TOKEN?.trim() || process.env.AUTH_SECRET || 'dev-only-insecure-session-secret-change-me';
}

function toHex(bytes: Uint8Array): string {
  let value = '';
  for (const byte of bytes) value += byte.toString(16).padStart(2, '0');
  return value;
}

async function sign(label: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(label))));
}

/** Deterministic signature handed to the renderer; safe to place in an asset URL. */
export async function mediaAccessToken(): Promise<string> {
  return sign(TOKEN_LABEL);
}

/** Constant-time check of a `?mediaToken=` value. */
export async function verifyMediaAccessToken(token: string | null | undefined): Promise<boolean> {
  if (!token || !/^[0-9a-f]{64}$/i.test(token)) return false;
  const expected = await mediaAccessToken();
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= expected.charCodeAt(index) ^ token.toLowerCase().charCodeAt(index);
  }
  return diff === 0;
}

/** Build a `/media/<projectId>/<asset>` URL, adding the internal token when one is provided. */
export function mediaUrl(projectId: string, asset: string, baseUrl = '', token?: string): string {
  const path = `${baseUrl}/media/${encodeURIComponent(projectId)}/${asset.split('/').map(encodeURIComponent).join('/')}`;
  return token ? `${path}?${MEDIA_TOKEN_PARAM}=${encodeURIComponent(token)}` : path;
}

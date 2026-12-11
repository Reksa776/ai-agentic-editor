// Edge-compatible auth helpers (used by middleware and server routes).
// Session token = base64url(JSON payload) + "." + base64url(HMAC-SHA256 signature).

export const SESSION_COOKIE = 'ai-editor-session';
export const SESSION_TTL_SECONDS = 60 * 60 * 12;

export type SessionUser = { email: string; name?: string };

type SessionPayload = SessionUser & { exp: number };

const encoder = new TextEncoder();

function secret(): string {
  return process.env.AUTH_SECRET || 'dev-only-insecure-session-secret-change-me';
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function signaturesMatch(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function createSessionToken(user: SessionUser, ttlSeconds = SESSION_TTL_SECONDS): Promise<string> {
  const payload: SessionPayload = { email: user.email, name: user.name, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), encoder.encode(body)));
  return `${body}.${toBase64Url(signature)}`;
}

export async function verifySessionToken(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  try {
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(), fromBase64Url(signature), encoder.encode(body));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as SessionPayload;
    if (!payload?.email || typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) return null;
    return { email: payload.email, name: payload.name };
  } catch {
    return null;
  }
}

function configuredUsers(): Array<{ email: string; password: string; name?: string }> {
  const users: Array<{ email: string; password: string; name?: string }> = [];
  for (const entry of (process.env.AUTH_USERS || '').split(/[,\n]/)) {
    const [email, password, name] = entry.split(':').map((part) => part?.trim());
    if (email && password) users.push({ email: email.toLowerCase(), password, name });
  }
  const email = process.env.AUTH_EMAIL?.trim();
  const password = process.env.AUTH_PASSWORD;
  if (email && password) users.push({ email: email.toLowerCase(), password, name: process.env.AUTH_NAME?.trim() });
  if (!users.length) users.push({ email: 'admin@local', password: 'editor123', name: 'Local Editor' });
  return users;
}

function constantTimeEqual(a: string, b: string): boolean {
  // Compare fixed-size digests so length differences do not short-circuit.
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i += 1) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

export function authenticateCredentials(email: string, password: string): SessionUser | null {
  const normalized = email.trim().toLowerCase();
  const user = configuredUsers().find((candidate) => candidate.email === normalized);
  if (!user) {
    // Still run a comparison so missing users take similar time.
    constantTimeEqual(password, 'invalid-credential');
    return null;
  }
  if (!constantTimeEqual(password, user.password)) return null;
  return { email: user.email, name: user.name || user.email.split('@')[0] };
}

export function devCredentialsEnabled(): boolean {
  return process.env.AUTH_SHOW_DEV_CREDENTIALS === '1';
}

export function devCredentialsHint(): { email: string; password: string } | null {
  if (!devCredentialsEnabled()) return null;
  return {
    email: process.env.AUTH_EMAIL?.trim() || 'admin@local',
    password: process.env.AUTH_PASSWORD || 'editor123',
  };
}

export function sessionCookieOptions(maxAge = SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    // LAN installs usually run over plain HTTP; only require HTTPS when explicitly enabled.
    secure: process.env.AUTH_COOKIE_SECURE === '1',
    path: '/',
    maxAge,
  };
}

import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { MEDIA_TOKEN_PARAM, verifyMediaAccessToken } from '@/lib/media-token';

const PUBLIC_PATHS = ['/login', '/api/auth/login', '/api/auth/logout'];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();

  // The Remotion renderer fetches media from a headless browser without the editor session cookie.
  // It signs its `/media/*` URLs with the internal token instead (see lib/media-token.ts), so a valid
  // token is accepted for media only — for footage, images and the voice-over audio alike.
  if (pathname.startsWith('/media/') && (await verifyMediaAccessToken(req.nextUrl.searchParams.get(MEDIA_TOKEN_PARAM)))) {
    return NextResponse.next();
  }

  const user = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  if (user) return NextResponse.next();

  // API and media consumers expect JSON/HTTP statuses rather than an HTML redirect.
  if (pathname.startsWith('/api/') || pathname.startsWith('/media/')) {
    return NextResponse.json({ error: 'Authentication required', code: 'UNAUTHENTICATED' }, { status: 401 });
  }

  const loginUrl = req.nextUrl.clone();
  loginUrl.pathname = '/login';
  loginUrl.search = '';
  const next = `${pathname}${search}`;
  if (next && next !== '/') loginUrl.searchParams.set('next', next);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

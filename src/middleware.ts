import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth/session';

const PUBLIC_EXACT_PATHS = new Set([
  '/login',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/health',
  '/manifest.webmanifest',
  '/sw.js',
  '/favicon.ico',
]);

// Routes that enforce their own multi-mode authentication inside the Route Handler
// (CRON_SECRET for the hourly job; for capture: session cookie OR X-App-Pin OR Bearer CAPTURE_API_TOKEN with rate limiting).
const SELF_AUTH_API_PATHS = new Set(['/api/capture', '/api/cron/sales-sync']);

const PUBLIC_PREFIXES = ['/_next/', '/icons/'];

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  if (SELF_AUTH_API_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const secret = process.env.SESSION_SECRET ?? '';
  const hasAuthConfig = Boolean(process.env.APP_PIN && secret && secret.length >= 16);

  if (!hasAuthConfig) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Server authentication is not configured.' },
        { status: 503 }
      );
    }
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.searchParams.set('setup', 'missing');
    return NextResponse.redirect(loginUrl);
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isAuthenticated = await verifySessionToken(token, secret);

  if (isAuthenticated) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const loginUrl = req.nextUrl.clone();
  loginUrl.pathname = '/login';
  if (pathname !== '/') {
    loginUrl.searchParams.set('next', pathname);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

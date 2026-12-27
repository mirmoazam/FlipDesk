import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth/session';

/**
 * Defense-in-depth auth check for API Route Handlers (in addition to middleware).
 * Returns a 401/503 NextResponse if unauthorized, or null if valid.
 */
export async function requireApiAuth(req: NextRequest): Promise<NextResponse | null> {
  const env = getServerEnv();
  if (!env.hasAuthConfig) {
    return NextResponse.json(
      { error: 'Server authentication is not configured. Check APP_PIN and SESSION_SECRET.' },
      { status: 503 }
    );
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isValid = await verifySessionToken(token, env.sessionSecret);
  if (!isValid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return null;
}

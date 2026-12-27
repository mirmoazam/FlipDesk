import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import {
  SESSION_COOKIE_NAME,
  verifyPinConstantTime,
  verifySessionToken,
} from '@/lib/auth/session';
import {
  checkPinRateLimit,
  clearFailedPinAttempts,
  extractClientKey,
  recordFailedPinAttempt,
} from '@/lib/auth/rate-limit';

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

/**
 * Multi-mode authentication for /api/capture (iOS Shortcut, web UI, or local worker).
 * Accepts:
 *   1. Valid signed session cookie (logged-in browser)
 *   2. X-App-Pin header matching APP_PIN (rate limited)
 *   3. Authorization: Bearer <token> or X-Capture-Token matching CAPTURE_API_TOKEN (if set, rate limited)
 */
export async function requireCaptureAuth(
  req: NextRequest
): Promise<{ ok: true; method: 'session' | 'pin' | 'token' } | { ok: false; response: NextResponse }> {
  const env = getServerEnv();
  if (!env.hasAuthConfig && !env.captureApiToken) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Server authentication is not configured.' },
        { status: 503 }
      ),
    };
  }

  // 1. Check session cookie first (no rate-limit query needed when already logged in).
  if (env.hasAuthConfig) {
    const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (await verifySessionToken(cookieToken, env.sessionSecret)) {
      return { ok: true, method: 'session' };
    }
  }

  const pinHeader = req.headers.get('x-app-pin')?.trim() ?? '';
  const authHeader = req.headers.get('authorization')?.trim() ?? '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const captureHeader = req.headers.get('x-capture-token')?.trim() ?? bearerToken;

  if (!pinHeader && !captureHeader) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Unauthorized. Provide a session cookie, X-App-Pin, or Bearer token.' },
        { status: 401 }
      ),
    };
  }

  // Rate limit header-based authentication attempts.
  const clientKey = extractClientKey(req);
  const limit = await checkPinRateLimit(clientKey);
  if (!limit.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Too many failed auth attempts. Try again in ${limit.retryAfterSeconds}s.` },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      ),
    };
  }

  if (captureHeader && env.captureApiToken) {
    if (await verifyPinConstantTime(captureHeader, env.captureApiToken)) {
      await clearFailedPinAttempts(clientKey);
      return { ok: true, method: 'token' };
    }
  }

  if (pinHeader && env.appPin) {
    if (await verifyPinConstantTime(pinHeader, env.appPin)) {
      await clearFailedPinAttempts(clientKey);
      return { ok: true, method: 'pin' };
    }
  }

  await recordFailedPinAttempt(clientKey);
  return {
    ok: false,
    response: NextResponse.json({ error: 'Unauthorized. Invalid PIN or token.' }, { status: 401 }),
  };
}

import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { pinLoginSchema } from '@/lib/validation';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createSessionToken,
  verifyPinConstantTime,
} from '@/lib/auth/session';
import {
  checkPinRateLimit,
  clearFailedPinAttempts,
  extractClientKey,
  recordFailedPinAttempt,
} from '@/lib/auth/rate-limit';

export async function POST(req: NextRequest) {
  const env = getServerEnv();
  if (!env.hasAuthConfig) {
    return NextResponse.json(
      {
        error:
          'Server authentication is not configured. Set APP_PIN and a 16+ character SESSION_SECRET.',
      },
      { status: 503 }
    );
  }

  const clientKey = extractClientKey(req);
  const limit = await checkPinRateLimit(clientKey);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: `Too many failed PIN attempts. Try again in ${limit.retryAfterSeconds}s.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = pinLoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid PIN format.' },
      { status: 400 }
    );
  }

  const isValid = await verifyPinConstantTime(parsed.data.pin, env.appPin);
  if (!isValid) {
    await recordFailedPinAttempt(clientKey);
    const remainingAfter = Math.max(0, limit.remaining - 1);
    return NextResponse.json(
      {
        error:
          remainingAfter > 0
            ? `Incorrect PIN. ${remainingAfter} attempt${remainingAfter === 1 ? '' : 's'} left before temporary lockout.`
            : 'Incorrect PIN. Temporary lockout active.',
      },
      { status: 401 }
    );
  }

  await clearFailedPinAttempts(clientKey);
  const { token } = await createSessionToken(env.sessionSecret);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });

  return response;
}

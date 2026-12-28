import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { exchangeEbayAuthCode } from '@/lib/ebay';

const STATE_COOKIE = 'flipdesk_ebay_oauth_state';

function safeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const code = req.nextUrl.searchParams.get('code') ?? '';
  const state = req.nextUrl.searchParams.get('state') ?? '';
  const expectedState = req.cookies.get(STATE_COOKIE)?.value ?? '';

  if (!code || !state || !expectedState || !safeEquals(state, expectedState)) {
    return NextResponse.json(
      { error: 'Invalid or expired OAuth state. Restart from /api/ebay/oauth/start.' },
      { status: 400 }
    );
  }

  try {
    const { refreshToken, expiresIn } = await exchangeEbayAuthCode(code);

    const html = `<!doctype html>
<html lang="en-CA">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>FlipDesk — eBay Connected</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; padding: 24px; max-width: 680px; margin: 0 auto; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 20px; }
    pre { background: #0f172a; color: #f8fafc; padding: 12px; border-radius: 10px; overflow-x: auto; font-size: 12px; word-break: break-all; white-space: pre-wrap; }
    a { color: #138466; font-weight: 600; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <h1>eBay OAuth Token Received</h1>
    <p>Save this value strictly in your server-side environment variables (<code>.env.local</code> and Vercel). Do not commit it to Git.</p>
    <p><strong>Refresh token lifetime:</strong> ${Math.round(expiresIn / 86400)} days</p>
    <pre>EBAY_REFRESH_TOKEN=${refreshToken.replace(/[<>&]/g, '')}</pre>
    <p>After saving and restarting the server, call <code>/api/ebay/policies</code> to copy your policy IDs and merchant location key.</p>
    <p><a href="/">← Back to FlipDesk</a></p>
  </div>
</body>
</html>`;

    const res = new NextResponse(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
    res.cookies.set(STATE_COOKIE, '', { path: '/api/ebay/oauth/callback', maxAge: 0 });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'eBay OAuth exchange failed.' },
      { status: 502 }
    );
  }
}

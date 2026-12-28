import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { buildEbayAuthorizeUrl } from '@/lib/ebay';

const STATE_COOKIE = 'flipdesk_ebay_oauth_state';

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  try {
    const state = crypto.randomBytes(24).toString('hex');
    const authUrl = buildEbayAuthorizeUrl(state);

    const res = NextResponse.redirect(authUrl);
    res.cookies.set(STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/api/ebay/oauth/callback',
      maxAge: 600,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to start eBay OAuth flow.' },
      { status: 503 }
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { ebay } = getServerEnv();
  return NextResponse.json({
    env: ebay.env,
    marketplaceId: ebay.marketplaceId,
    hasAppCredentials: ebay.hasAppCredentials,
    hasOAuthConfig: ebay.hasOAuthConfig,
    hasUserToken: ebay.hasUserToken,
    hasPolicies: ebay.hasPolicies,
    readyToPush: ebay.hasUserToken && ebay.hasPolicies,
  });
}

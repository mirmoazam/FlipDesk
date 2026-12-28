import { NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';

export async function GET() {
  const env = getServerEnv();
  return NextResponse.json({
    ok: true,
    service: 'flipdesk',
    phase: 6,
    configured: {
      auth: env.hasAuthConfig,
      supabase: env.hasSupabaseConfig,
      gemini: env.hasGeminiConfig,
      captureToken: Boolean(env.captureApiToken),
      ebayReady: env.ebay.hasUserToken && env.ebay.hasPolicies,
      websiteReady: env.website.ready,
      ebayEnv: env.ebay.env,
    },
  });
}

import { NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';

export async function GET() {
  const env = getServerEnv();
  return NextResponse.json({
    ok: true,
    service: 'flipdesk',
    phase: 4,
    configured: {
      auth: env.hasAuthConfig,
      supabase: env.hasSupabaseConfig,
      gemini: env.hasGeminiConfig,
      captureToken: Boolean(env.captureApiToken),
    },
  });
}

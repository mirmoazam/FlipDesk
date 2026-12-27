import { NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';

export async function GET() {
  const env = getServerEnv();
  return NextResponse.json({
    ok: true,
    service: 'flipdesk',
    phase: 1,
    configured: {
      auth: env.hasAuthConfig,
      supabase: env.hasSupabaseConfig,
    },
  });
}

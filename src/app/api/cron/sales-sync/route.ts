import { NextRequest, NextResponse } from 'next/server';
import { verifyPinConstantTime } from '@/lib/auth/session';
import { getServerEnv } from '@/lib/env';
import { runSalesSync } from '@/lib/sales-sync';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** Called every hour by Vercel Schedules (vercel.json), which sends CRON_SECRET as a bearer token. */
export async function GET(req: NextRequest) {
  const { cronSecret } = getServerEnv();
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET is not set.' }, { status: 503 });
  }
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (!(await verifyPinConstantTime(token, cronSecret))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const report = await runSalesSync('scheduled');
    return NextResponse.json({ checked: report.checked, problems: report.problems.length });
  } catch (err) {
    console.error('Scheduled sales sync failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Sync failed.' }, { status: 500 });
  }
}

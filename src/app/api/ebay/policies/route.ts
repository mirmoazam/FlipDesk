import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { getEbayPoliciesAndLocations } from '@/lib/ebay';

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  try {
    const data = await getEbayPoliciesAndLocations();
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load eBay policies.' },
      { status: 502 }
    );
  }
}

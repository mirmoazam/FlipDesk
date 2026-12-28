import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { getEbayCategorySuggestions } from '@/lib/ebay';

export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
  if (q.length < 2) {
    return NextResponse.json({ categories: [] });
  }

  try {
    const categories = await getEbayCategorySuggestions(q);
    return NextResponse.json({ categories });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to fetch eBay categories.' },
      { status: 502 }
    );
  }
}

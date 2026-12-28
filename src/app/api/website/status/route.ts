import { NextRequest, NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth/guard';
import { getServerEnv } from '@/lib/env';
import { getWebsiteCategories } from '@/lib/woocommerce';

/** Reports whether the WooCommerce store is set up, and proves the key works by reading categories. */
export async function GET(req: NextRequest) {
  const authError = await requireApiAuth(req);
  if (authError) return authError;

  const { website } = getServerEnv();
  if (!website.ready) {
    return NextResponse.json({ ready: false, categories: [], error: null });
  }
  try {
    return NextResponse.json({ ready: true, categories: await getWebsiteCategories(), error: null });
  } catch (err) {
    return NextResponse.json({
      ready: false,
      categories: [],
      error: err instanceof Error ? err.message : 'Could not reach the website.',
    });
  }
}

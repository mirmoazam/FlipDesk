import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { AppHeader } from '@/components/AppHeader';
import { ShortcutGuide } from '@/components/ShortcutGuide';

export default function ShortcutPage() {
  return (
    <div className="min-h-screen bg-slate-50">
      <AppHeader active="capture" />
      <main className="mx-auto max-w-2xl px-4 py-5">
        <div className="mb-4 flex items-center gap-2">
          <Link
            href="/capture/source"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            aria-label="Back to source capture"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              iOS Safari Shortcut
            </h1>
            <p className="text-xs text-slate-500">One-tap Share Sheet capture to /api/capture</p>
          </div>
        </div>
        <ShortcutGuide />
      </main>
    </div>
  );
}

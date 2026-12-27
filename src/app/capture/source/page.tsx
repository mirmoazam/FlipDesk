import { Suspense } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { AppHeader } from '@/components/AppHeader';
import { SourceCaptureForm } from '@/components/SourceCaptureForm';

export default function SourceCapturePage() {
  return (
    <div className="min-h-screen bg-slate-50">
      <AppHeader active="capture" />
      <main className="mx-auto max-w-2xl px-4 py-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              aria-label="Back to items"
            >
              <ChevronLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                Extract From Source
              </h1>
              <p className="text-xs text-slate-500">
                Paste text or attach a screenshot for quote-verified Gemini extraction
              </p>
            </div>
          </div>
          <Link
            href="/shortcut"
            className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            iOS Shortcut
          </Link>
        </div>

        <Suspense
          fallback={
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading…
            </div>
          }
        >
          <SourceCaptureForm />
        </Suspense>
      </main>
    </div>
  );
}

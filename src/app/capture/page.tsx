import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { AppHeader } from '@/components/AppHeader';
import { CaptureForm } from '@/components/CaptureForm';

export default function CapturePage() {
  return (
    <div className="min-h-screen bg-slate-50">
      <AppHeader active="capture" />
      <main className="mx-auto max-w-2xl px-4 py-5">
        <div className="mb-4 flex items-center gap-2">
          <Link
            href="/"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            aria-label="Back to items"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">Capture Item</h1>
            <p className="text-xs text-slate-500">Photos, inspection details &amp; optional link</p>
          </div>
        </div>
        <CaptureForm />
      </main>
    </div>
  );
}

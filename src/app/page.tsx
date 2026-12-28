import { AppHeader } from '@/components/AppHeader';
import { ItemsList } from '@/components/ItemsList';

export default function HomePage() {
  return (
    <div className="min-h-screen bg-slate-50 pb-safe">
      <AppHeader active="items" />
      <main className="mx-auto max-w-2xl px-4 py-5">
        <div className="mb-4">
          <h1 className="text-lg font-bold tracking-tight text-slate-900">FlipDesk Dashboard</h1>
          <p className="text-xs text-slate-500">
            Status tracking, review, listings &amp; CSV export · Prices in CAD
          </p>
        </div>
        <ItemsList />
      </main>
    </div>
  );
}

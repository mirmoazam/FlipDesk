'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import type { SalesSyncReport } from '@/lib/sales-sync';

interface SyncStatus {
  scheduleReady: boolean;
  last: { created_at: string; payload: SalesSyncReport } | null;
  facebookToDelete: Array<{ id: string; label: string }>;
}

/** Shows the hourly sold check, and runs it on demand. */
export function SalesSyncPanel({ onSynced }: { onSynced: () => void }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/sync', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: SyncStatus | null) => json && setStatus(json))
      .catch(() => undefined);
  }, []);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/sync', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as SyncStatus & { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not check for sales.');
      setStatus(json);
      onSynced();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check for sales.');
    } finally {
      setBusy(false);
    }
  }

  const last = status?.last;
  const itemLink = (i: { id: string; label: string }) => (
    <Link href={`/items/${i.id}`} className="font-semibold underline">
      {i.label}
    </Link>
  );

  return (
    <section aria-label="Sales check" className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Sales check</h2>
          <p>
            {last
              ? `Last checked ${new Date(last.created_at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}`
              : 'Not checked yet'}
            {status && (status.scheduleReady ? ' · runs every hour' : ' · hourly check is not switched on')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-700 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Check now
        </button>
      </div>

      {error && <p className="text-red-700">{error}</p>}
      {last?.payload.sold.map((i) => (
        <p key={i.id} className="text-emerald-700">Sold: {itemLink(i)}</p>
      ))}
      {last?.payload.updated.map((i) => (
        <p key={i.id} className="text-emerald-700">
          Some sold: {itemLink(i)}, {i.left} left. Change the number on Facebook yourself.
        </p>
      ))}
      {last?.payload.problems.map((p, n) => (
        <p key={n} className="flex items-start gap-1.5 text-red-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{itemLink(p)}: {p.message}</span>
        </p>
      ))}
      {last && last.payload.skipped > 0 && (
        <p className="text-amber-800">{last.payload.skipped} items were not reached. Tap Check now again.</p>
      )}
      {status?.facebookToDelete.map((i) => (
        <p key={i.id} className="flex items-start gap-1.5 text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>Sold, but still on Facebook: {itemLink(i)}. Delete it there, then confirm in its Listings tab.</span>
        </p>
      ))}
    </section>
  );
}

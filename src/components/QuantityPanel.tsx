'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, PackageCheck } from 'lucide-react';
import { PLATFORM_LABELS } from '@/types/database';

interface ChannelStock {
  platform: 'ebay' | 'website';
  quantity: number | null;
  live: boolean;
  error: string | null;
}

async function saveQuantity(itemId: string, body: { quantity: number; merge_item_id?: string }) {
  const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/quantity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string; channels?: ChannelStock[] };
  if (!res.ok) throw new Error(json.error ?? 'Could not update the quantity.');
  return json.channels ?? [];
}

function parseQuantity(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

const INPUT =
  'w-20 rounded-xl border border-slate-300 px-3 py-2 text-base text-slate-900 focus:border-brand-600 focus:outline-none';

/** Total stock for this item. Changes only the number on listings that already exist. */
export function QuantityPanel({
  itemId,
  quantity,
  isSold,
  onUpdated,
  onError,
}: {
  itemId: string;
  quantity: number;
  isSold: boolean;
  onUpdated: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [value, setValue] = useState(String(quantity));
  const [channels, setChannels] = useState<ChannelStock[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => setValue(String(quantity)), [quantity]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/quantity`, { cache: 'no-store' });
    if (res.ok) setChannels(((await res.json()) as { channels: ChannelStock[] }).channels);
  }, [itemId]);
  useEffect(() => void load().catch(() => undefined), [load]);

  const next = parseQuantity(value);
  const existing = channels?.filter((c) => c.quantity !== null) ?? [];

  async function save() {
    if (next === null) return;
    const live = existing.filter((c) => c.live).map((c) => `${PLATFORM_LABELS[c.platform]} (now ${c.quantity})`);
    if (live.length > 0 && !window.confirm(`Set the quantity to ${next} on ${live.join(' and ')}?`)) return;
    setBusy(true);
    setSaved(false);
    try {
      setChannels(await saveQuantity(itemId, { quantity: next }));
      setSaved(true);
      await onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not update the quantity.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Quantity</h2>
        <p className="text-xs text-slate-500">
          How many you have in total now. Updates the listings you already have; never makes a new one.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={100}
          step={1}
          aria-label="Total quantity"
          value={value}
          disabled={isSold || busy}
          onChange={(e) => {
            setValue(e.target.value);
            setSaved(false);
          }}
          className={INPUT}
        />
        <button
          type="button"
          onClick={() => void save()}
          disabled={isSold || busy || next === null}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-600 py-2.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PackageCheck className="h-3.5 w-3.5" />}
          {existing.length > 0 ? 'Update quantity everywhere' : 'Save quantity'}
        </button>
      </div>
      {channels?.map((c) => (
        <p key={c.platform} className={`text-xs ${c.error ? 'text-red-700' : 'text-slate-600'}`}>
          {PLATFORM_LABELS[c.platform]}:{' '}
          {c.error ??
            (c.quantity === null ? 'not listed yet' : `${c.quantity} in stock${c.live ? '' : ' (draft)'}`)}
        </p>
      ))}
      {saved && !channels?.some((c) => c.error) && (
        <p role="status" className="text-xs font-semibold text-emerald-700">
          Quantity saved.
        </p>
      )}
      <p className="text-[11px] text-slate-500">
        Facebook has no connection, so change the number there yourself. A sale on one site does not
        lower the others.
      </p>
    </section>
  );
}

/** Shown when this item is the same product as one that is already listed. */
export function DuplicateNotice({
  itemId,
  itemQuantity,
  duplicate,
  onUpdated,
  onError,
}: {
  itemId: string;
  itemQuantity: number;
  duplicate: { id: string; label: string | null; quantity: number };
  onUpdated: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [total, setTotal] = useState(String(Math.min(100, duplicate.quantity + itemQuantity)));
  const [busy, setBusy] = useState(false);
  const next = parseQuantity(total);
  const name = duplicate.label || 'an item';

  async function merge() {
    if (next === null) return;
    if (!window.confirm(`Set "${name}" to ${next} in stock, and not list this one separately?`)) return;
    setBusy(true);
    try {
      const channels = await saveQuantity(duplicate.id, { quantity: next, merge_item_id: itemId });
      await onUpdated();
      const failed = channels.filter((c) => c.error);
      if (failed.length > 0) {
        onError(
          `Saved in FlipDesk, but not on ${failed.map((c) => PLATFORM_LABELS[c.platform]).join(' and ')}. Open "${name}" and update the quantity again.`
        );
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not update the quantity.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
      <p className="flex items-start gap-2 text-sm font-semibold">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Already listed:{' '}
          <Link href={`/items/${duplicate.id}`} className="underline">
            {name}
          </Link>
        </span>
      </p>
      <p>Got another one? Update that listing’s quantity instead of posting a duplicate.</p>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 font-semibold">
          Total you have now
          <input type="number" inputMode="numeric" min={1} max={100} step={1} value={total} disabled={busy} onChange={(e) => setTotal(e.target.value)} className={`${INPUT} bg-white`} />
        </label>
        <button type="button" onClick={() => void merge()} disabled={busy || next === null} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-600 py-2.5 font-semibold text-white disabled:opacity-50">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Update quantity
        </button>
      </div>
    </section>
  );
}

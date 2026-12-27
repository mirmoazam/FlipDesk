'use client';

import { useState } from 'react';
import { Copy, Check, Smartphone, ShieldCheck } from 'lucide-react';

const SAFARI_JS_SNIPPET = `(() => {
  const title = document.title || '';
  const url = location.href || '';
  const selected = (window.getSelection && String(window.getSelection())) || '';

  const main =
    document.querySelector('#dp, #ppd, main, [role="main"], article') ||
    document.body;

  const rawText = selected.trim() || (main ? main.innerText : '') || '';
  const visibleText = rawText
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim()
    .slice(0, 45000);

  completion({
    url,
    page_title: title,
    visible_text: visibleText,
  });
})();`;

export function ShortcutGuide() {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(SAFARI_JS_SNIPPET);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-5 pb-safe">
      <div className="flex items-start gap-3 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">
        <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
        <div className="space-y-1">
          <p className="font-semibold">Send any Safari product page straight to FlipDesk</p>
          <p className="text-xs text-brand-800">
            Requires FlipDesk deployed to an HTTPS URL (e.g., Vercel) with{' '}
            <code className="rounded bg-white px-1 font-mono">GEMINI_API_KEY</code> set.
          </p>
        </div>
      </div>

      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Step 1: Enable Shortcut JavaScript</h2>
        <p className="text-xs leading-relaxed text-slate-600">
          On your iPhone: <strong>Settings → Apps → Shortcuts → Advanced</strong> (or{' '}
          <strong>Settings → Shortcuts → Advanced</strong> on older iOS) → turn ON{' '}
          <strong>Allow Running Scripts</strong>.
        </p>
      </section>

      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Step 2: Create the Shortcut</h2>
        <ol className="list-decimal space-y-2.5 pl-4 text-xs leading-relaxed text-slate-700">
          <li>
            Open the <strong>Shortcuts</strong> app → tap <strong>+</strong> → rename it{' '}
            <strong>Send to FlipDesk</strong>.
          </li>
          <li>
            Tap the <strong>(i)</strong> info icon at the bottom → turn ON{' '}
            <strong>Show in Share Sheet</strong> → tap <strong>Done</strong>.
          </li>
          <li>
            At the top where it says <em>Receive Any input</em>, tap <strong>Any</strong> →
            select only <strong>Safari web pages</strong>.
          </li>
        </ol>
      </section>

      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            Step 3: Add “Run JavaScript on Web Page”
          </h2>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy JS'}
          </button>
        </div>
        <p className="text-xs text-slate-600">
          Add action <strong>Run JavaScript on Web Page</strong>, ensure the input is{' '}
          <strong>Shortcut Input</strong>, and replace its script with:
        </p>
        <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3 text-[11px] leading-relaxed text-slate-100">
          <code>{SAFARI_JS_SNIPPET}</code>
        </pre>
        <p className="text-[11px] text-slate-500">
          Tip: If you highlight specific product text on the page before running the Shortcut, it
          sends only your selection; otherwise it captures the main visible product section.
        </p>
      </section>

      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">
          Step 4: Add “Get Dictionary Value” + “Get Contents of URL”
        </h2>
        <ol className="list-decimal space-y-2.5 pl-4 text-xs leading-relaxed text-slate-700">
          <li>
            Add action <strong>Get Contents of URL</strong>.
          </li>
          <li>
            URL:{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">
              https://YOUR-VERCEL-APP.vercel.app/api/capture
            </code>
          </li>
          <li>
            Tap <strong>Show More</strong>:
            <ul className="mt-1.5 list-disc space-y-1.5 pl-4">
              <li>
                <strong>Method:</strong> <code>POST</code>
              </li>
              <li>
                <strong>Headers:</strong>
                <br />• <code>Content-Type</code>: <code>application/json</code>
                <br />• <code>X-App-Pin</code>: <em>(your APP_PIN)</em>{' '}
                <span className="text-slate-500">
                  — or <code>Authorization</code>: <code>Bearer YOUR_CAPTURE_API_TOKEN</code>
                </span>
              </li>
              <li>
                <strong>Request Body:</strong> <code>JSON</code>
                <br />• Key <code>url</code> (Text) →{' '}
                <em>JavaScript Result → Dictionary Value → url</em>
                <br />• Key <code>page_title</code> (Text) →{' '}
                <em>JavaScript Result → Dictionary Value → page_title</em>
                <br />• Key <code>visible_text</code> (Text) →{' '}
                <em>JavaScript Result → Dictionary Value → visible_text</em>
                <br />• Key <code>source_type</code> (Text) → <code>shortcut</code>
              </li>
            </ul>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Shortcut tip: Easier alternative — set <strong>Request Body</strong> to{' '}
              <strong>File</strong> and pick <strong>JavaScript Result</strong> directly!
              FlipDesk accepts the exact JSON keys <code>url</code>, <code>page_title</code>, and{' '}
              <code>visible_text</code> returned by the script above.
            </p>
          </li>
          <li>
            Add action <strong>Show Result</strong> (or <strong>Quick Look</strong>) so you see
            how many verified claims were extracted.
          </li>
        </ol>
      </section>

      <div className="flex items-start gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-sm">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
        <p>
          <strong>Security tip:</strong> Set an optional{' '}
          <code className="rounded bg-slate-100 px-1 font-mono">CAPTURE_API_TOKEN</code> in Vercel
          and use <code>Authorization: Bearer &lt;token&gt;</code> in the Shortcut instead of your
          login PIN so you can rotate it independently anytime.
        </p>
      </div>
    </div>
  );
}

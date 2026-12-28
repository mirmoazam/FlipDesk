import { chromium, type Browser } from 'playwright';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { loadWorkerConfig, type WorkerConfig } from './env.js';
import { detectBlockOrLogin, rootDomainKey, validateSubmittedUrl } from './guards.js';
import { extractProductDetailsFromPage } from './extract-dom.js';
import { postToCapturePipeline } from './capture-client.js';

interface CaptureJobRow {
  id: string;
  item_id: string | null;
  url: string | null;
  attempts: number;
  metadata: Record<string, unknown>;
}

const STALE_LOCK_MS = 15 * 60 * 1000;
const RUN_ONCE = process.argv.includes('--once');

let shuttingDown = false;
let activeJobId: string | null = null;
let browser: Browser | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(msg: string) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(`[${ts}] [flipdesk-worker] ${msg}`);
}

async function recoverStaleLocks(supabase: SupabaseClient) {
  const cutoff = new Date(Date.now() - STALE_LOCK_MS).toISOString();
  const { data } = await supabase
    .from('sources')
    .update({
      capture_status: 'pending',
      locked_at: null,
    })
    .eq('type', 'url')
    .eq('capture_status', 'processing')
    .lt('locked_at', cutoff)
    .select('id');

  if (data && data.length > 0) {
    log(`Recovered ${data.length} stale processing job lock(s).`);
  }
}

async function claimNextJob(supabase: SupabaseClient): Promise<CaptureJobRow | null> {
  const { data: candidates, error } = await supabase
    .from('sources')
    .select('id, item_id, url, attempts, metadata')
    .eq('type', 'url')
    .eq('capture_status', 'pending')
    .order('created_at', { ascending: true })
    .limit(1);

  if (error) {
    log(`Error polling jobs: ${error.message}`);
    return null;
  }

  const candidate = (candidates ?? [])[0] as CaptureJobRow | undefined;
  if (!candidate) return null;

  // Atomic conditional claim so concurrent workers cannot grab the same job.
  const { data: claimed, error: claimError } = await supabase
    .from('sources')
    .update({
      capture_status: 'processing',
      locked_at: new Date().toISOString(),
      attempts: (candidate.attempts ?? 0) + 1,
      last_error: null,
    })
    .eq('id', candidate.id)
    .eq('capture_status', 'pending')
    .select('id, item_id, url, attempts, metadata')
    .maybeSingle();

  if (claimError || !claimed) {
    return null;
  }

  return claimed as CaptureJobRow;
}

async function markJobFailed(
  supabase: SupabaseClient,
  job: CaptureJobRow,
  code: string,
  message: string
) {
  await supabase
    .from('sources')
    .update({
      capture_status: 'failed',
      locked_at: null,
      last_error: message.slice(0, 1000),
    })
    .eq('id', job.id);

  await supabase.from('events').insert({
    item_id: job.item_id,
    type: code === 'blocked_or_captcha' || code === 'login_required' ? 'capture_job_blocked' : 'capture_job_failed',
    payload: {
      source_id: job.id,
      url: job.url,
      reason_code: code,
      message: message.slice(0, 500),
      screenshot_requested: true,
    },
  });

  log(`Job ${job.id} FAILED (${code}): ${message}`);
}

async function ensureVisibleBrowser(): Promise<Browser> {
  if (browser && browser.isConnected()) {
    return browser;
  }
  log('Launching visible Chromium window (no stealth, no proxy, no logins)...');
  browser = await chromium.launch({
    headless: false,
    args: ['--no-first-run', '--no-default-browser-check'],
  });
  return browser;
}

async function processJob(
  supabase: SupabaseClient,
  config: WorkerConfig,
  job: CaptureJobRow
) {
  activeJobId = job.id;
  log(`Claimed job ${job.id} (item=${job.item_id ?? 'new'})`);

  await supabase.from('events').insert({
    item_id: job.item_id,
    type: 'job_claimed',
    payload: { source_id: job.id, url: job.url, attempt: job.attempts },
  });

  const urlCheck = validateSubmittedUrl(job.url ?? '');
  if (!urlCheck.ok) {
    await markJobFailed(
      supabase,
      job,
      'invalid_url',
      `Invalid URL: ${urlCheck.reason} Please upload a screenshot instead.`
    );
    activeJobId = null;
    return;
  }

  const submittedUrl = urlCheck.url;
  const allowedRootDomain = rootDomainKey(submittedUrl.hostname);

  const visibleBrowser = await ensureVisibleBrowser();
  // Fresh ephemeral context: no saved cookies, no logins, no proxies, no stealth plugins.
  const context = await visibleBrowser.newContext({
    viewport: { width: 1280, height: 850 },
    locale: 'en-CA',
  });

  try {
    const page = await context.newPage();
    page.setDefaultTimeout(config.pageTimeoutMs);

    // Prevent crawling or unexpected top-level redirects to unrelated sites.
    await page.route('**/*', async (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        try {
          const targetHost = new URL(req.url()).hostname;
          if (rootDomainKey(targetHost) !== allowedRootDomain) {
            log(`Blocked cross-origin navigation to ${targetHost}`);
            await route.abort();
            return;
          }
        } catch {
          await route.abort();
          return;
        }
      }
      await route.continue();
    });

    log(`Opening submitted URL: ${submittedUrl.toString()}`);
    const response = await page.goto(submittedUrl.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: config.pageTimeoutMs,
    });

    // Brief wait so dynamic price/spec sections settle visibly on the single page.
    await page.waitForTimeout(config.settleWaitMs);

    const httpStatus = response ? response.status() : null;
    const finalUrl = page.url();
    const extracted = await extractProductDetailsFromPage(page);

    const blockCheck = detectBlockOrLogin({
      httpStatus,
      finalUrl,
      pageTitle: extracted.pageTitle,
      bodyText: extracted.bodyText,
    });

    if (blockCheck.blocked) {
      await markJobFailed(
        supabase,
        job,
        blockCheck.code ?? 'blocked_or_captcha',
        blockCheck.userMessage ??
          'Blocked by site. Please take a screenshot of the product page and upload it via Add Source.'
      );
      return;
    }

    log(
      `Read page "${extracted.pageTitle.slice(0, 70)}" (${extracted.visibleProductText.length} chars, ${extracted.imageUrls.length} image URL(s)). Sending to /api/capture...`
    );

    const captureRes = await postToCapturePipeline(config, {
      item_id: job.item_id,
      source_type: 'playwright',
      url: submittedUrl.toString(),
      page_title: extracted.pageTitle,
      visible_text: extracted.visibleProductText,
      image_urls: extracted.imageUrls,
    });

    if (!captureRes.ok) {
      await markJobFailed(
        supabase,
        job,
        'pipeline_error',
        `Extraction pipeline error (${captureRes.error ?? 'unknown'}). Your page was read, or you can upload a screenshot via Add Source.`
      );
      return;
    }

    await supabase
      .from('sources')
      .update({
        capture_status: 'extracted',
        page_title: extracted.pageTitle || null,
        locked_at: null,
        last_error: null,
      })
      .eq('id', job.id);

    const claims = Array.isArray(captureRes.body.extracted_claims)
      ? captureRes.body.extracted_claims.length
      : 0;
    const rejected =
      typeof captureRes.body.rejected_count === 'number' ? captureRes.body.rejected_count : 0;
    const conflicts =
      typeof captureRes.body.conflicts_found === 'number' ? captureRes.body.conflicts_found : 0;

    await supabase.from('events').insert({
      item_id: job.item_id,
      type: 'capture_job_completed',
      payload: {
        source_id: job.id,
        capture_source_id: captureRes.body.source_id ?? null,
        verified_claims: claims,
        rejected_unverified: rejected,
        conflicts_found: conflicts,
        image_url_count: extracted.imageUrls.length,
      },
    });

    log(
      `Job ${job.id} DONE — ${claims} verified claim(s), ${rejected} dropped, ${conflicts} conflict(s).`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await markJobFailed(
      supabase,
      job,
      'navigation_error',
      `Could not read page (${message.slice(0, 180)}). Please take a screenshot of the product page and upload it via Add Source.`
    );
  } finally {
    await context.close().catch(() => undefined);
    activeJobId = null;
  }
}

async function releaseActiveLock(supabase: SupabaseClient) {
  if (!activeJobId) return;
  const id = activeJobId;
  activeJobId = null;
  try {
    await supabase
      .from('sources')
      .update({ capture_status: 'pending', locked_at: null })
      .eq('id', id)
      .eq('capture_status', 'processing');
    log(`Released lock on job ${id} during shutdown.`);
  } catch {
    // Non-fatal
  }
}

async function main() {
  const config = loadWorkerConfig();
  const supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const handleShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`Received ${signal} — shutting down cleanly...`);
    await releaseActiveLock(supabase);
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void handleShutdown('SIGINT'));
  process.on('SIGTERM', () => void handleShutdown('SIGTERM'));

  log(`FlipDesk worker started (mode=${RUN_ONCE ? 'once' : 'poll'}, target=${config.appBaseUrl}).`);
  log('Guardrails: visible Chromium | one page at a time | no logins, crawling, stealth, proxies, or CAPTCHA solving.');

  await recoverStaleLocks(supabase);

  while (!shuttingDown) {
    const job = await claimNextJob(supabase);
    if (job) {
      await processJob(supabase, config, job);
      if (RUN_ONCE) break;
    } else {
      if (RUN_ONCE) {
        log('No pending URL jobs found.');
        break;
      }
      await sleep(config.pollIntervalMs);
    }
  }

  if (browser) {
    await browser.close().catch(() => undefined);
  }
  log('Worker exited cleanly.');
}

main().catch((err) => {
  console.error('[flipdesk-worker] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});

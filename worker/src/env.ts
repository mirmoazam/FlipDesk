import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(workerRoot, '..');

// Load worker/.env first if present, then fall back to FlipDesk's root .env.local
// so developers do not have to duplicate secrets unnecessarily.
const workerEnvPath = path.join(workerRoot, '.env');
const rootEnvLocalPath = path.join(projectRoot, '.env.local');

if (fs.existsSync(workerEnvPath)) {
  dotenv.config({ path: workerEnvPath, override: false });
}
if (fs.existsSync(rootEnvLocalPath)) {
  dotenv.config({ path: rootEnvLocalPath, override: false });
}

export interface WorkerConfig {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  appBaseUrl: string;
  appPin: string;
  captureApiToken: string;
  pollIntervalMs: number;
  pageTimeoutMs: number;
  settleWaitMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadWorkerConfig(): WorkerConfig {
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/$/, '');
  const supabaseServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const appBaseUrl = (process.env.APP_BASE_URL ?? 'http://localhost:3000').trim().replace(/\/$/, '');
  const appPin = (process.env.APP_PIN ?? '').trim();
  const rawToken = (process.env.CAPTURE_API_TOKEN ?? '').trim();
  const captureApiToken = rawToken && !rawToken.includes('replace-with') ? rawToken : '';

  const missing: string[] = [];
  if (!supabaseUrl) missing.push('SUPABASE_URL');
  if (!supabaseServiceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!appPin && !captureApiToken) missing.push('APP_PIN (or CAPTURE_API_TOKEN)');

  if (missing.length > 0) {
    throw new Error(
      `Missing required worker environment variable(s): ${missing.join(', ')}. ` +
        `Check worker/.env or ../.env.local.`
    );
  }

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    appBaseUrl,
    appPin,
    captureApiToken,
    pollIntervalMs: parsePositiveInt(process.env.WORKER_POLL_INTERVAL_MS, 5000),
    pageTimeoutMs: parsePositiveInt(process.env.WORKER_PAGE_TIMEOUT_MS, 30000),
    settleWaitMs: parsePositiveInt(process.env.WORKER_SETTLE_WAIT_MS, 2500),
  };
}

import https from 'node:https';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getServerEnv } from '@/lib/env';

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

/**
 * Returns a server-only Supabase admin client using SUPABASE_SERVICE_ROLE_KEY.
 * Callers MUST verify the user's APP_PIN session before using this client.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const { supabaseUrl, supabaseServiceRoleKey } = getServerEnv();
  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new Error(
      'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment variables.'
    );
  }

  const cacheSignature = `${supabaseUrl}::${supabaseServiceRoleKey.length}`;
  if (cachedClient && cachedKey === cacheSignature) {
    return cachedClient;
  }

  cachedClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedKey = cacheSignature;
  return cachedClient;
}

export async function createSignedMediaUrl(storagePath: string): Promise<string | null> {
  const { storageBucket, signedUrlTtlSeconds } = getServerEnv();
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase.storage
    .from(storageBucket)
    .createSignedUrl(storagePath, signedUrlTtlSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

function postObjectOnce(
  endpointUrl: string,
  serviceRoleKey: string,
  payload: Buffer,
  contentType: string
): Promise<{ statusCode: number; body: string }> {
  const url = new URL(endpointUrl);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        agent: false, // Force a fresh TLS/HTTP1.1 socket on every attempt
        timeout: 30_000,
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
          'Content-Type': contentType,
          'Content-Length': String(payload.length),
          'Cache-Control': 'max-age=3600',
          'x-upsert': 'true',
          Connection: 'close',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Upload socket timed out'));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

/**
 * Uploads binary media to Supabase Storage using a fresh HTTP/1.1 TLS socket per
 * attempt. Avoids Node/undici reusing broken HTTP/2 connections when an edge or
 * local firewall resets an outbound upload.
 */
export async function uploadStorageObjectWithRetry(
  storagePath: string,
  payload: Buffer,
  contentType: string,
  maxAttempts = 6
): Promise<void> {
  const { supabaseUrl, supabaseServiceRoleKey, storageBucket } = getServerEnv();
  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new Error(
      'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment variables.'
    );
  }

  const encodedPath = storagePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const endpoint = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(
    storageBucket
  )}/${encodedPath}`;

  let lastError = 'Unknown upload error';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const result = await postObjectOnce(endpoint, supabaseServiceRoleKey, payload, contentType);
      if (result.statusCode >= 200 && result.statusCode < 300) {
        return;
      }

      lastError = `HTTP ${result.statusCode}: ${result.body.slice(0, 200)}`;
      if (result.statusCode < 500) {
        // Non-transient client error (e.g., bad mime type or bucket missing).
        break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }

  throw new Error(`Photo upload failed: ${lastError}`);
}

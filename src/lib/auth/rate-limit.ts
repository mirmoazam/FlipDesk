import { NextRequest } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { hashIdentifier } from '@/lib/auth/session';

const memoryAttempts = new Map<string, number[]>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function extractClientKey(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers.get('x-real-ip');
  if (realIp) {
    return realIp.trim();
  }
  return 'unknown-client';
}

function pruneWindow(timestamps: number[], windowStartMs: number): number[] {
  return timestamps.filter((ts) => ts >= windowStartMs);
}

/**
 * Checks failed PIN attempt rate limit for a given client identifier.
 * Uses Supabase `events` table when configured so limits persist across
 * Vercel serverless invocations; falls back to in-memory tracking otherwise.
 */
export async function checkPinRateLimit(clientIp: string): Promise<RateLimitResult> {
  const env = getServerEnv();
  const maxAttempts = env.pinRateLimitMaxAttempts;
  const windowMs = env.pinRateLimitWindowSeconds * 1000;
  const nowMs = Date.now();
  const windowStartIso = new Date(nowMs - windowMs).toISOString();
  const keyHash = await hashIdentifier(`${clientIp}:${env.sessionSecret || 'fallback'}`);

  if (env.hasSupabaseConfig) {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('events')
        .select('created_at')
        .eq('type', 'auth_pin_failed')
        .eq('payload->>client_hash', keyHash)
        .gte('created_at', windowStartIso)
        .order('created_at', { ascending: true });

      if (!error && data) {
        const count = data.length;
        if (count >= maxAttempts) {
          const oldestMs = new Date(data[0].created_at as string).getTime();
          const retryAfterSeconds = Math.max(1, Math.ceil((oldestMs + windowMs - nowMs) / 1000));
          return { allowed: false, remaining: 0, retryAfterSeconds };
        }
        return {
          allowed: true,
          remaining: Math.max(0, maxAttempts - count),
          retryAfterSeconds: 0,
        };
      }
    } catch {
      // Fall through to in-memory check if database is temporarily unreachable.
    }
  }

  const current = pruneWindow(memoryAttempts.get(keyHash) ?? [], nowMs - windowMs);
  memoryAttempts.set(keyHash, current);

  if (current.length >= maxAttempts) {
    const oldestMs = current[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestMs + windowMs - nowMs) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - current.length),
    retryAfterSeconds: 0,
  };
}

export async function recordFailedPinAttempt(clientIp: string): Promise<void> {
  const env = getServerEnv();
  const windowMs = env.pinRateLimitWindowSeconds * 1000;
  const nowMs = Date.now();
  const keyHash = await hashIdentifier(`${clientIp}:${env.sessionSecret || 'fallback'}`);

  const current = pruneWindow(memoryAttempts.get(keyHash) ?? [], nowMs - windowMs);
  current.push(nowMs);
  memoryAttempts.set(keyHash, current);

  if (env.hasSupabaseConfig) {
    try {
      const supabase = getSupabaseAdmin();
      await supabase.from('events').insert({
        item_id: null,
        type: 'auth_pin_failed',
        payload: { client_hash: keyHash },
      });
    } catch {
      // Memory tracker already recorded the failure.
    }
  }
}

export async function clearFailedPinAttempts(clientIp: string): Promise<void> {
  const env = getServerEnv();
  const keyHash = await hashIdentifier(`${clientIp}:${env.sessionSecret || 'fallback'}`);
  memoryAttempts.delete(keyHash);

  if (env.hasSupabaseConfig) {
    try {
      const supabase = getSupabaseAdmin();
      await supabase
        .from('events')
        .delete()
        .eq('type', 'auth_pin_failed')
        .eq('payload->>client_hash', keyHash);
    } catch {
      // Non-fatal cleanup error.
    }
  }
}

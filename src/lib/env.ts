export function getServerEnv() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim() ?? '';
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const storageBucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'flipdesk-media';
  const appPin = process.env.APP_PIN ?? '';
  const sessionSecret = process.env.SESSION_SECRET ?? '';

  const maxAttemptsRaw = Number.parseInt(process.env.PIN_RATE_LIMIT_MAX_ATTEMPTS ?? '5', 10);
  const windowSecondsRaw = Number.parseInt(process.env.PIN_RATE_LIMIT_WINDOW_SECONDS ?? '900', 10);
  const signedUrlTtlRaw = Number.parseInt(process.env.SIGNED_URL_TTL_SECONDS ?? '900', 10);

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    storageBucket,
    appPin,
    sessionSecret,
    pinRateLimitMaxAttempts: Number.isFinite(maxAttemptsRaw) && maxAttemptsRaw > 0 ? maxAttemptsRaw : 5,
    pinRateLimitWindowSeconds:
      Number.isFinite(windowSecondsRaw) && windowSecondsRaw > 0 ? windowSecondsRaw : 900,
    signedUrlTtlSeconds: Number.isFinite(signedUrlTtlRaw) && signedUrlTtlRaw > 0 ? signedUrlTtlRaw : 900,
    hasSupabaseConfig: Boolean(supabaseUrl && supabaseServiceRoleKey),
    hasAuthConfig: Boolean(appPin && sessionSecret && sessionSecret.length >= 16),
  };
}

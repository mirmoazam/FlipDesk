export function getServerEnv() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim() ?? '';
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const storageBucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'flipdesk-media';
  const appPin = process.env.APP_PIN ?? '';
  const sessionSecret = process.env.SESSION_SECRET ?? '';
  const isReal = (v: string) => Boolean(v && !v.includes('replace-with'));

  const geminiApiKey = isReal(process.env.GEMINI_API_KEY?.trim() ?? '')
    ? process.env.GEMINI_API_KEY!.trim()
    : '';
  const geminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const captureApiToken = isReal(process.env.CAPTURE_API_TOKEN?.trim() ?? '')
    ? process.env.CAPTURE_API_TOKEN!.trim()
    : '';

  const cronSecret = isReal(process.env.CRON_SECRET?.trim() ?? '')
    ? process.env.CRON_SECRET!.trim()
    : '';

  const ebayEnvRaw = (process.env.EBAY_ENV?.trim().toLowerCase() || 'sandbox');
  const ebayEnv: 'sandbox' | 'production' = ebayEnvRaw === 'production' ? 'production' : 'sandbox';
  const ebayMarketplaceId = process.env.EBAY_MARKETPLACE_ID?.trim() || 'EBAY_CA';
  const ebayClientId = process.env.EBAY_CLIENT_ID?.trim() ?? '';
  const ebayClientSecret = process.env.EBAY_CLIENT_SECRET?.trim() ?? '';
  const ebayRuName = process.env.EBAY_RU_NAME?.trim() ?? '';
  const ebayRefreshToken = process.env.EBAY_REFRESH_TOKEN?.trim() ?? '';
  const ebayMerchantLocationKey = process.env.EBAY_MERCHANT_LOCATION_KEY?.trim() ?? '';
  const ebayFulfillmentPolicyId = process.env.EBAY_FULFILLMENT_POLICY_ID?.trim() ?? '';
  const ebayPaymentPolicyId = process.env.EBAY_PAYMENT_POLICY_ID?.trim() ?? '';
  const ebayReturnPolicyId = process.env.EBAY_RETURN_POLICY_ID?.trim() ?? '';

  const wooStoreUrl = process.env.WOO_STORE_URL?.trim() ?? '';
  const wooConsumerKey = process.env.WOO_CONSUMER_KEY?.trim() ?? '';
  const wooConsumerSecret = process.env.WOO_CONSUMER_SECRET?.trim() ?? '';

  const maxAttemptsRaw = Number.parseInt(process.env.PIN_RATE_LIMIT_MAX_ATTEMPTS ?? '5', 10);
  const windowSecondsRaw = Number.parseInt(process.env.PIN_RATE_LIMIT_WINDOW_SECONDS ?? '900', 10);
  const signedUrlTtlRaw = Number.parseInt(process.env.SIGNED_URL_TTL_SECONDS ?? '900', 10);

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    storageBucket,
    appPin,
    sessionSecret,
    geminiApiKey,
    geminiModel,
    captureApiToken,
    cronSecret,
    ebay: {
      env: ebayEnv,
      marketplaceId: ebayMarketplaceId,
      clientId: isReal(ebayClientId) ? ebayClientId : '',
      clientSecret: isReal(ebayClientSecret) ? ebayClientSecret : '',
      ruName: isReal(ebayRuName) ? ebayRuName : '',
      refreshToken: isReal(ebayRefreshToken) ? ebayRefreshToken : '',
      merchantLocationKey: isReal(ebayMerchantLocationKey) ? ebayMerchantLocationKey : '',
      fulfillmentPolicyId: isReal(ebayFulfillmentPolicyId) ? ebayFulfillmentPolicyId : '',
      paymentPolicyId: isReal(ebayPaymentPolicyId) ? ebayPaymentPolicyId : '',
      returnPolicyId: isReal(ebayReturnPolicyId) ? ebayReturnPolicyId : '',
      hasAppCredentials: isReal(ebayClientId) && isReal(ebayClientSecret),
      hasOAuthConfig: isReal(ebayClientId) && isReal(ebayClientSecret) && isReal(ebayRuName),
      hasUserToken: isReal(ebayClientId) && isReal(ebayClientSecret) && isReal(ebayRefreshToken),
      hasPolicies:
        isReal(ebayMerchantLocationKey) &&
        isReal(ebayFulfillmentPolicyId) &&
        isReal(ebayPaymentPolicyId) &&
        isReal(ebayReturnPolicyId),
    },
    website: {
      storeUrl: wooStoreUrl,
      consumerKey: isReal(wooConsumerKey) ? wooConsumerKey : '',
      consumerSecret: isReal(wooConsumerSecret) ? wooConsumerSecret : '',
      // HTTPS only: the key and secret travel in the Authorization header.
      ready:
        /^https:\/\/[^/]/i.test(wooStoreUrl) && isReal(wooConsumerKey) && isReal(wooConsumerSecret),
    },
    pinRateLimitMaxAttempts: Number.isFinite(maxAttemptsRaw) && maxAttemptsRaw > 0 ? maxAttemptsRaw : 5,
    pinRateLimitWindowSeconds:
      Number.isFinite(windowSecondsRaw) && windowSecondsRaw > 0 ? windowSecondsRaw : 900,
    signedUrlTtlSeconds: Number.isFinite(signedUrlTtlRaw) && signedUrlTtlRaw > 0 ? signedUrlTtlRaw : 900,
    hasSupabaseConfig: Boolean(supabaseUrl && supabaseServiceRoleKey),
    hasAuthConfig: Boolean(appPin && sessionSecret && sessionSecret.length >= 16),
    hasGeminiConfig: Boolean(geminiApiKey),
  };
}

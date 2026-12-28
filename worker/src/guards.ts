/**
 * Safety & block-detection guards for the local Playwright worker.
 * Zero evasion, zero bypasses, zero CAPTCHA solving.
 */

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^\[::1\]$/,
  /\.local$/i,
];

export function validateSubmittedUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Empty URL submitted.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `Disallowed URL protocol: ${parsed.protocol}` };
  }

  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, reason: 'Private/local network URLs are not allowed.' };
  }

  return { ok: true, url: parsed };
}

/**
 * Computes a coarse root host for allowing benign same-site redirects
 * (e.g. amazon.ca <-> www.amazon.ca) while refusing unrelated origin jumps.
 */
export function rootDomainKey(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/^www\./, '').split('.');
  if (parts.length <= 2) return parts.join('.');
  // Handle common second-level TLDs like .co.uk / .com.au
  const lastTwo = parts.slice(-2).join('.');
  if (['co.uk', 'com.au', 'co.jp', 'com.br', 'com.mx'].includes(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

const LOGIN_PATH_PATTERNS = [
  /\/ap\/signin/i,
  /\/ap\/register/i,
  /\/signin\b/i,
  /\/login\b/i,
  /\/log-in\b/i,
  /\/account\/login/i,
  /\/auth\/login/i,
  /\/checkpoint\b/i,
  /\/challenge\b/i,
];

const BLOCK_TITLE_PATTERNS = [
  /robot check/i,
  /captcha/i,
  /access denied/i,
  /attention required/i,
  /just a moment/i,
  /verify you are human/i,
  /are you a human/i,
  /security check/i,
  /sorry! something went wrong/i,
  /page not found/i,
  /sign in/i,
];

const BLOCK_BODY_PATTERNS = [
  /enter the characters you see below/i,
  /type the characters you see in this image/i,
  /sorry, we just need to make sure you're not a robot/i,
  /verify you are human/i,
  /unusual traffic from your computer network/i,
  /enable javascript and cookies to continue/i,
  /checking your browser before accessing/i,
  /please verify you are a human/i,
  /click the button below to continue shopping/i,
  /automated access to amazon data/i,
];

export interface BlockCheckResult {
  blocked: boolean;
  code?: string;
  userMessage?: string;
}

export function detectBlockOrLogin(input: {
  httpStatus: number | null;
  finalUrl: string;
  pageTitle: string;
  bodyText: string;
}): BlockCheckResult {
  if (input.httpStatus !== null && [401, 403, 429, 503].includes(input.httpStatus)) {
    return {
      blocked: true,
      code: `http_${input.httpStatus}`,
      userMessage: `Site returned HTTP ${input.httpStatus} (blocked or rate-limited). Please take a screenshot of the product page and upload it via Add Source.`,
    };
  }

  try {
    const parsed = new URL(input.finalUrl);
    if (LOGIN_PATH_PATTERNS.some((re) => re.test(parsed.pathname))) {
      return {
        blocked: true,
        code: 'login_required',
        userMessage:
          'Site redirected to a login/checkpoint page (no logins are performed). Please take a screenshot of the product page and upload it via Add Source.',
      };
    }
  } catch {
    // Ignore malformed final URL check
  }

  const title = input.pageTitle.trim();
  const bodySample = input.bodyText.slice(0, 6000);

  if (BLOCK_TITLE_PATTERNS.some((re) => re.test(title))) {
    return {
      blocked: true,
      code: 'blocked_or_captcha',
      userMessage: `Blocked/CAPTCHA/sign-in page detected ("${title.slice(0, 80)}"). Please take a screenshot of the product page and upload it via Add Source.`,
    };
  }

  if (BLOCK_BODY_PATTERNS.some((re) => re.test(bodySample))) {
    return {
      blocked: true,
      code: 'blocked_or_captcha',
      userMessage:
        'Bot check or CAPTCHA detected (FlipDesk never solves CAPTCHAs). Please take a screenshot of the product page and upload it via Add Source.',
    };
  }

  if (input.bodyText.trim().length < 80) {
    return {
      blocked: true,
      code: 'empty_page',
      userMessage:
        'Page loaded with almost no readable text (may be blocked or script-gated). Please take a screenshot of the product page and upload it via Add Source.',
    };
  }

  return { blocked: false };
}

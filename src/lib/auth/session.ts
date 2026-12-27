/**
 * Edge-safe HMAC-SHA256 session cookie & constant-time PIN verification.
 * Uses only Web Crypto API so it runs identically in Next.js Edge Middleware
 * and Node.js API Route Handlers.
 */

export const SESSION_COOKIE_NAME = 'flipdesk_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days

interface SessionPayload {
  sub: 'owner';
  iat: number;
  exp: number;
  nonce: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * Constant-time PIN verification by hashing both values to SHA-256 digests
 * so differing lengths do not leak timing information.
 */
export async function verifyPinConstantTime(candidatePin: string, expectedPin: string): Promise<boolean> {
  if (!expectedPin || !candidatePin) return false;
  const [candidateDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(candidatePin)),
    crypto.subtle.digest('SHA-256', encoder.encode(expectedPin)),
  ]);
  return constantTimeEqualBytes(new Uint8Array(candidateDigest), new Uint8Array(expectedDigest));
}

export async function createSessionToken(secret: string): Promise<{ token: string; expiresAt: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + SESSION_TTL_SECONDS;

  const nonceBytes = new Uint8Array(12);
  crypto.getRandomValues(nonceBytes);

  const payload: SessionPayload = {
    sub: 'owner',
    iat: nowSec,
    exp: expSec,
    nonce: bytesToBase64Url(nonceBytes),
  };

  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuffer));

  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: expSec,
  };
}

export async function verifySessionToken(token: string | undefined | null, secret: string): Promise<boolean> {
  if (!token || !secret || secret.length < 16) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  try {
    const key = await importHmacKey(secret);
    const expectedSig = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64))
    );
    const providedSig = base64UrlToBytes(sigB64);

    if (!constantTimeEqualBytes(expectedSig, providedSig)) {
      return false;
    }

    const decoded = decoder.decode(base64UrlToBytes(payloadB64));
    const payload = JSON.parse(decoded) as Partial<SessionPayload>;
    const nowSec = Math.floor(Date.now() / 1000);

    if (payload.sub !== 'owner') return false;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return false;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) return false;

    return true;
  } catch {
    return false;
  }
}

export async function hashIdentifier(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  const bytes = new Uint8Array(digest);
  return Array.from(bytes.slice(0, 16))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

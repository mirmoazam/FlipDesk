import http from 'node:http';
import https from 'node:https';
import type { WorkerConfig } from './env.js';

export interface CapturePayload {
  item_id: string | null;
  source_type: 'playwright';
  url: string;
  page_title: string;
  visible_text: string;
  image_urls: string[];
}

export interface CaptureApiResult {
  ok: boolean;
  statusCode: number;
  body: Record<string, unknown>;
  error?: string;
}

function sendJsonOnce(
  endpointUrl: string,
  headers: Record<string, string>,
  payloadJson: string
): Promise<{ statusCode: number; body: string }> {
  const url = new URL(endpointUrl);
  const isHttps = url.protocol === 'https:';
  const bodyBuf = Buffer.from(payloadJson, 'utf8');
  const lib = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        agent: false, // Fresh socket avoids broken HTTP/2 reuse on Windows
        timeout: 90_000,
        headers: {
          ...headers,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': String(bodyBuf.length),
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

    req.on('timeout', () => req.destroy(new Error('Request to /api/capture timed out')));
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

export async function postToCapturePipeline(
  config: WorkerConfig,
  payload: CapturePayload
): Promise<CaptureApiResult> {
  const endpoint = `${config.appBaseUrl}/api/capture`;
  const headers: Record<string, string> = {};

  if (config.captureApiToken) {
    headers.Authorization = `Bearer ${config.captureApiToken}`;
  } else if (config.appPin) {
    headers['X-App-Pin'] = config.appPin;
  }

  const json = JSON.stringify(payload);
  let lastErr = 'Unknown error';

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await sendJsonOnce(endpoint, headers, json);
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(res.body) as Record<string, unknown>;
      } catch {
        parsed = { raw: res.body.slice(0, 300) };
      }

      if (res.statusCode >= 200 && res.statusCode < 300) {
        return { ok: true, statusCode: res.statusCode, body: parsed };
      }

      return {
        ok: false,
        statusCode: res.statusCode,
        body: parsed,
        error: String(parsed.error ?? `HTTP ${res.statusCode}`),
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
  }

  return { ok: false, statusCode: 0, body: {}, error: lastErr };
}

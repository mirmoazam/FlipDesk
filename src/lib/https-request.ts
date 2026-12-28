import https from 'node:https';

/**
 * One-shot HTTPS request on a fresh HTTP/1.1 TLS socket (avoids intermittent
 * Node/Windows HTTP/2 connection resets). Never follows redirects, so
 * Authorization headers are only ever sent to the host given here.
 */
export function httpsRequest(options: {
  hostname: string;
  path: string;
  method: 'GET' | 'POST' | 'PUT';
  headers: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}): Promise<{ statusCode: number; body: string }> {
  const payloadBuf = options.body ? Buffer.from(options.body, 'utf8') : null;
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: options.hostname,
        port: 443,
        path: options.path,
        method: options.method,
        agent: false,
        timeout: options.timeoutMs ?? 25_000,
        headers: {
          ...options.headers,
          ...(payloadBuf ? { 'Content-Length': String(payloadBuf.length) } : {}),
          Connection: 'close',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`${options.hostname} request timed out`)));
    req.on('error', reject);
    if (payloadBuf) req.write(payloadBuf);
    req.end();
  });
}

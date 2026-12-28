/** Uploads one prepared photo or video straight to private storage, then records it on the item. */

async function postJson(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof json.error === 'string' ? json.error : `Upload failed (${res.status}).`);
  }
  return json;
}

/** XMLHttpRequest because fetch cannot report upload progress. */
function putFile(url: string, file: File, onProgress?: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      const detail = /mime|size|large/i.test(xhr.responseText)
        ? ' Storage refused this file type or size. Has migration 0004 been run?'
        : '';
      reject(new Error(`Upload failed (${xhr.status}).${detail}`));
    };
    xhr.onerror = () => reject(new Error('The upload was interrupted. Check your connection.'));
    xhr.send(file);
  });
}

export async function uploadItemMedia(
  itemId: string,
  kind: 'photo' | 'video',
  media: { file: File; originalName: string; width?: number; height?: number },
  onProgress?: (fraction: number) => void
): Promise<void> {
  const url = `/api/items/${encodeURIComponent(itemId)}/media`;
  const ticket = await postJson(url, { action: 'prepare', kind });
  await putFile(String(ticket.signed_url), media.file, onProgress);
  await postJson(url, {
    action: 'complete',
    kind,
    upload_id: ticket.upload_id,
    original_name: media.originalName.slice(0, 200),
    width: media.width,
    height: media.height,
  });
}

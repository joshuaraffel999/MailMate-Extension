// Attachment bytes, kept in the extension's own IndexedDB (shared by the side
// panel and the service worker). The campaign only stores names and sizes.
// Nothing here leaves the computer except through Zoho's own upload.

const DB = 'mailmate';
const STORE = 'attachments';
/** Raw bytes per chunk sent to the Zoho tab (base64 makes it ~1.33 MB). */
export const CHUNK_BYTES = 1024 * 1024;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export function putAttachment(id: string, file: Blob): Promise<IDBValidKey> {
  return tx('readwrite', (s) => s.put(file, id));
}

export function getAttachment(id: string): Promise<Blob | undefined> {
  return tx('readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>);
}

export function deleteAttachment(id: string): Promise<undefined> {
  return tx('readwrite', (s) => s.delete(id));
}

export function clearAttachments(): Promise<undefined> {
  return tx('readwrite', (s) => s.clear());
}

/** One chunk of a stored file as base64, for the Zoho tab. */
export async function readChunk(id: string, index: number): Promise<{ data: string; last: boolean } | null> {
  const blob = await getAttachment(id);
  if (!blob) return null;
  const start = index * CHUNK_BYTES;
  const bytes = new Uint8Array(await blob.slice(start, start + CHUNK_BYTES).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { data: btoa(bin), last: start + CHUNK_BYTES >= blob.size };
}

import { useRef, useState } from 'react';
import { formatBytes, validateAttachments } from '../../campaign/limits';
import { deleteAttachment, putAttachment } from '../../storage/attachments';
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, type AttachmentMeta, type Campaign } from '../../types';

function iconFor(f: AttachmentMeta): string {
  if (f.type.startsWith('image/')) return '🖼';
  if (/zip|compressed|rar|7z/.test(f.type)) return '🗜';
  return '📄';
}

/** Files attached to every email of the campaign: add with the button or by dropping files here. */
export function AttachmentList({
  campaign,
  update,
  disabled,
}: {
  campaign: Campaign;
  update: (fn: (c: Campaign) => Campaign) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const files = campaign.attachments ?? [];
  const total = files.reduce((n, f) => n + f.size, 0);

  async function add(list: FileList | File[]) {
    const picked = Array.from(list);
    if (!picked.length) return;
    const err = validateAttachments([...files, ...picked]);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const metas: AttachmentMeta[] = [];
      for (const f of picked) {
        const meta = { id: crypto.randomUUID(), name: f.name, size: f.size, type: f.type || 'application/octet-stream' };
        await putAttachment(meta.id, f);
        metas.push(meta);
      }
      update((c) => ({ ...c, attachments: [...(c.attachments ?? []), ...metas] }));
    } catch (e) {
      setError(`Could not save the file: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  function remove(id: string) {
    setError(null);
    update((c) => ({ ...c, attachments: (c.attachments ?? []).filter((f) => f.id !== id) }));
    void deleteAttachment(id).catch(() => undefined);
  }

  return (
    <div
      className={`attachments${over ? ' drop' : ''}`}
      onDragOver={(e) => {
        if (disabled || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (disabled || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void add(e.dataTransfer.files);
      }}
    >
      <div className="attach-head">
        <button type="button" className="secondary small" disabled={disabled || busy} onClick={() => input.current?.click()}>
          📎 {busy ? 'Adding…' : 'Attach files'}
        </button>
        {files.length > 0 && (
          <span className="hint small">
            {files.length} file{files.length > 1 ? 's' : ''} · {formatBytes(total)}
          </span>
        )}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {files.length > 0 && (
        <ul className="attach-list">
          {files.map((f) => (
            <li key={f.id}>
              <span aria-hidden="true">{iconFor(f)}</span>
              <span className="attach-name" title={f.name}>
                {f.name}
              </span>
              <span className="hint small">{formatBytes(f.size)}</span>
              <button type="button" className="link" aria-label={`Remove ${f.name}`} disabled={disabled} onClick={() => remove(f.id)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error small">{error}</p>}
      <p className="hint small">
        Every recipient gets the same files. Max {MAX_ATTACHMENTS} files, {formatBytes(MAX_ATTACHMENT_BYTES)} total. You can also drop files here.
      </p>
    </div>
  );
}

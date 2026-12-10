import { useRef, useState } from 'react';
import type { Campaign } from '../../types';
import { classify, splitPasted } from '../../campaign/recipients';
import { analyzeCsv, columnValues, type CsvTable } from '../../csv/import-parser';
import { RecipientList } from './RecipientList';

type Update = (fn: (c: Campaign) => Campaign) => void;

function addEntries(c: Campaign, raw: string[]): { next: Campaign; added: number; invalid: number; dupes: number } {
  const r = classify(raw, c.recipients.map((x) => x.email));
  return {
    next: {
      ...c,
      recipients: [...c.recipients, ...r.valid.map((email) => ({ email, state: 'pending' as const }))],
      invalidEntries: [...c.invalidEntries, ...r.invalid],
      duplicatesRemoved: c.duplicatesRemoved + r.duplicates.length,
    },
    added: r.valid.length,
    invalid: r.invalid.length,
    dupes: r.duplicates.length,
  };
}

export function RecipientsSection({ campaign, update }: { campaign: Campaign; update: Update }) {
  const [mode, setMode] = useState<'none' | 'add' | 'csv' | 'list'>('none');
  const [pasted, setPasted] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [csv, setCsv] = useState<{ name: string; table: CsvTable; column: number } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const c = campaign;
  const total = c.recipients.length;

  function addPasted() {
    const raw = splitPasted(pasted);
    if (!raw.length) return;
    const r = addEntries(c, raw);
    update(() => r.next);
    setPasted('');
    setMessage(
      `Added ${r.added}` +
        (r.dupes ? `, ${r.dupes} duplicate${r.dupes > 1 ? 's' : ''} skipped` : '') +
        (r.invalid ? `, ${r.invalid} invalid` : '') +
        '.',
    );
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) {
      setMessage('Please choose a .csv file.');
      return;
    }
    const table = analyzeCsv(await f.text());
    if (!table.rows.length) {
      setMessage('The CSV file has no rows.');
      return;
    }
    setCsv({ name: f.name, table, column: Math.max(0, table.emailColumn) });
    setMode('csv');
    setMessage(null);
  }

  const preview = csv ? classify(columnValues(csv.table, csv.column), c.recipients.map((x) => x.email)) : null;

  function importCsv() {
    if (!csv) return;
    const values = columnValues(csv.table, csv.column);
    const r = addEntries(c, values);
    update(() => r.next);
    setCsv(null);
    setMode('none');
    setMessage(`Imported ${r.added} from ${csv.name}` + (r.dupes ? `, ${r.dupes} duplicates skipped` : '') + (r.invalid ? `, ${r.invalid} invalid` : '') + '.');
  }

  return (
    <section aria-labelledby="rec-h">
      <h3 className="step" id="rec-h">
        01 / Recipients
      </h3>
      <div className="card">
        <div className="card-title-row">
          <span className="card-title">Recipient list</span>
          <span className="badge">{total} loaded</span>
        </div>

        <div className="big-buttons">
          <button type="button" className="tile" onClick={() => fileRef.current?.click()}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 16V4m0 0-4 4m4-4 4 4M4 20h16" />
            </svg>
            Import CSV
          </button>
          <button type="button" className="tile" onClick={() => setMode(mode === 'add' ? 'none' : 'add')} aria-expanded={mode === 'add'}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="10" cy="8" r="4" />
              <path d="M2 20c0-4 4-6 8-6M19 14v6m-3-3h6" />
            </svg>
            Add email
          </button>
        </div>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={onFile} />

        <div className="stats-row">
          <span>
            {total} valid · {c.duplicatesRemoved} duplicates · {c.invalidEntries.length} invalid
          </span>
          <button type="button" className="link accent" onClick={() => setMode(mode === 'list' ? 'none' : 'list')}>
            {mode === 'list' ? 'Hide list' : 'View list'}
          </button>
        </div>

        {message && (
          <p className="hint" role="status">
            {message}
          </p>
        )}

        {mode === 'add' && (
          <div className="sub-panel">
            <label htmlFor="paste">Addresses (separate with commas, spaces or new lines)</label>
            <textarea id="paste" rows={3} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="name@company.com" />
            <button type="button" onClick={addPasted} disabled={!pasted.trim()}>
              Add
            </button>
          </div>
        )}

        {mode === 'csv' && csv && preview && (
          <div className="sub-panel">
            <div className="card-title-row">
              <span className="card-title">{csv.name}</span>
              <span className="badge">{csv.table.rows.length} rows</span>
            </div>
            <label htmlFor="col">Email column</label>
            <select id="col" value={csv.column} onChange={(e) => setCsv({ ...csv, column: Number(e.target.value) })}>
              {csv.table.headers.map((h, i) => (
                <option key={i} value={i}>
                  {h || `Column ${i + 1}`}
                </option>
              ))}
            </select>
            <p className="hint">
              {preview.valid.length} new valid · {preview.duplicates.length} duplicates · {preview.invalid.length} invalid
            </p>
            <ul className="preview-list">
              {preview.valid.slice(0, 5).map((e) => (
                <li key={e}>{e}</li>
              ))}
              {preview.valid.length > 5 && <li className="hint">…and {preview.valid.length - 5} more</li>}
            </ul>
            {preview.invalid.length > 0 && (
              <button type="button" className="secondary small" onClick={() => navigator.clipboard.writeText(preview.invalid.join('\n'))}>
                Copy invalid rows
              </button>
            )}
            <div className="row-buttons">
              <button type="button" onClick={importCsv} disabled={!preview.valid.length}>
                Add {preview.valid.length} recipients
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setCsv(null);
                  setMode('none');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {mode === 'list' && (
          <div className="sub-panel">
            <RecipientList
              recipients={c.recipients}
              onRemove={(email) => update((cur) => ({ ...cur, recipients: cur.recipients.filter((r) => r.email !== email) }))}
            />
            {c.invalidEntries.length > 0 && (
              <>
                <p className="hint">Invalid entries (not added):</p>
                <ul className="preview-list invalid">
                  {c.invalidEntries.slice(0, 20).map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
                <button type="button" className="secondary small" onClick={() => navigator.clipboard.writeText(c.invalidEntries.join('\n'))}>
                  Copy invalid entries
                </button>
              </>
            )}
            {total > 0 &&
              (confirmClear ? (
                <div className="row-buttons">
                  <span>Remove all {total} recipients?</span>
                  <button
                    type="button"
                    className="danger small"
                    onClick={() => {
                      update((cur) => ({ ...cur, recipients: [], invalidEntries: [], duplicatesRemoved: 0 }));
                      setConfirmClear(false);
                    }}
                  >
                    Remove all
                  </button>
                  <button type="button" className="secondary small" onClick={() => setConfirmClear(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button type="button" className="link" onClick={() => setConfirmClear(true)}>
                  Clear list
                </button>
              ))}
          </div>
        )}
      </div>
    </section>
  );
}

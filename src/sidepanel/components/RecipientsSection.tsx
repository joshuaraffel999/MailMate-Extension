import { useRef, useState } from 'react';
import type { Campaign, Recipient } from '../../types';
import { classifyEntries, parsePasted, type Entry } from '../../campaign/recipients';
import { cleanName, guessName } from '../../campaign/personalize';
import { analyzeCsv, rowName, type CsvTable } from '../../csv/import-parser';
import { RecipientList } from './RecipientList';

type Update = (fn: (c: Campaign) => Campaign) => void;

/** Adds new addresses, and fills a missing (or guessed) name of an address already in the list. */
function addEntries(c: Campaign, entries: Entry[]): { next: Campaign; added: number; invalid: number; dupes: number; named: number } {
  const r = classifyEntries(entries, c.recipients.map((x) => x.email));
  let named = 0;
  const existing = c.recipients.map((x) => {
    const n = r.names.get(x.email);
    if (!n || (x.name && !x.nameGuessed)) return x;
    named++;
    return { ...x, name: n, nameGuessed: undefined };
  });
  return {
    next: {
      ...c,
      recipients: [...existing, ...r.valid.map((v): Recipient => ({ ...v, state: 'pending' }))],
      invalidEntries: [...c.invalidEntries, ...r.invalid],
      duplicatesRemoved: c.duplicatesRemoved + r.duplicates.length,
    },
    added: r.valid.length,
    invalid: r.invalid.length,
    dupes: r.duplicates.length,
    named,
  };
}

function summary(verb: string, r: { added: number; invalid: number; dupes: number; named: number }, from = ''): string {
  return (
    `${verb} ${r.added}${from}` +
    (r.dupes ? `, ${r.dupes} duplicate${r.dupes > 1 ? 's' : ''} skipped` : '') +
    (r.named ? `, ${r.named} name${r.named > 1 ? 's' : ''} added to addresses already in the list` : '') +
    (r.invalid ? `, ${r.invalid} invalid` : '') +
    '.'
  );
}

interface CsvState {
  name: string;
  table: CsvTable;
  column: number;
  nameColumn: number;
  lastNameColumn: number;
}

function csvEntries(csv: CsvState): Entry[] {
  return csv.table.rows.map((row) => {
    const name = cleanName(rowName(row, csv.nameColumn, csv.lastNameColumn));
    const raw = (row[csv.column] ?? '').trim();
    return name ? { raw, name } : { raw };
  });
}

export function RecipientsSection({ campaign, update }: { campaign: Campaign; update: Update }) {
  const [mode, setMode] = useState<'none' | 'add' | 'csv' | 'list'>('none');
  const [pasted, setPasted] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [csv, setCsv] = useState<CsvState | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const c = campaign;
  const total = c.recipients.length;
  const named = c.recipients.filter((r) => r.name && !r.nameGuessed).length;
  const guessed = c.recipients.filter((r) => r.name && r.nameGuessed).length;
  const guessable = c.recipients.filter((r) => !r.name && guessName(r.email)).length;

  function addPasted() {
    const entries = parsePasted(pasted);
    if (!entries.length) return;
    const r = addEntries(c, entries);
    update(() => r.next);
    setPasted('');
    setMessage(summary('Added', r));
  }

  const setRecipients = (fn: (r: Recipient) => Recipient) => update((cur) => ({ ...cur, recipients: cur.recipients.map(fn) }));

  function fillGuesses() {
    // Count from what is shown now: the update itself runs later.
    const n = c.recipients.filter((r) => !r.name && guessName(r.email)).length;
    setRecipients((r) => {
      const g = r.name ? undefined : guessName(r.email);
      return g ? { ...r, name: g, nameGuessed: true } : r;
    });
    setMessage(
      n
        ? `Guessed ${n} name${n > 1 ? 's' : ''} from the addresses. They show in grey and are not used until you accept them.`
        : 'No names could be guessed from the remaining addresses.',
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
    setCsv({ name: f.name, table, column: Math.max(0, table.emailColumn), nameColumn: table.nameColumn, lastNameColumn: table.lastNameColumn });
    setMode('csv');
    setMessage(null);
  }

  const preview = csv ? classifyEntries(csvEntries(csv), c.recipients.map((x) => x.email)) : null;
  const previewNamed = preview ? preview.valid.filter((v) => v.name).length : 0;

  function importCsv() {
    if (!csv) return;
    const r = addEntries(c, csvEntries(csv));
    update(() => r.next);
    setCsv(null);
    setMode('none');
    setMessage(summary('Imported', r, ` from ${csv.name}`));
  }

  const columnOptions = (none: string) => (
    <>
      <option value={-1}>{none}</option>
      {csv?.table.headers.map((h, i) => (
        <option key={i} value={i}>
          {h || `Column ${i + 1}`}
        </option>
      ))}
    </>
  );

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
            {total > 0 && ` · ${named} named`}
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
            <label htmlFor="paste">Addresses, with an optional name on the same line</label>
            <textarea
              id="paste"
              rows={4}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={'Anna Lee <anna@acme.com>\nbob@acme.com, Bob\ncarol@acme.com'}
            />
            <p className="hint small">
              One address per line with its name, like <code>Anna Lee &lt;anna@acme.com&gt;</code> or <code>anna@acme.com, Anna</code>. Lines
              with only addresses can hold several, separated by commas or spaces.
            </p>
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
            <div className="two-col">
              <div>
                <label htmlFor="name-col">Name column</label>
                <select id="name-col" value={csv.nameColumn} onChange={(e) => setCsv({ ...csv, nameColumn: Number(e.target.value) })}>
                  {columnOptions('None')}
                </select>
              </div>
              <div>
                <label htmlFor="last-col">Last name column</label>
                <select
                  id="last-col"
                  value={csv.lastNameColumn}
                  disabled={csv.nameColumn < 0}
                  onChange={(e) => setCsv({ ...csv, lastNameColumn: Number(e.target.value) })}
                >
                  {columnOptions('None (optional)')}
                </select>
              </div>
            </div>
            <p className="hint">
              {preview.valid.length} new valid · {preview.duplicates.length} duplicates · {preview.invalid.length} invalid
              {csv.nameColumn >= 0 && ` · ${preview.valid.length - previewNamed} without a name`}
            </p>
            <ul className="preview-list">
              {preview.valid.slice(0, 5).map((v) => (
                <li key={v.email}>
                  {v.email}
                  {v.name && <span className="muted"> → {v.name}</span>}
                </li>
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
            {total > 0 && (
              <div className="names-bar">
                <span>
                  {named} of {total} have a name
                  {guessed > 0 && ` · ${guessed} guessed`}
                </span>
                {guessable > 0 && (
                  <button type="button" className="secondary small" onClick={fillGuesses} title="Only fills empty names. Role addresses like info@ are skipped.">
                    Fill names from addresses
                  </button>
                )}
              </div>
            )}
            {guessed > 0 && (
              <div className="guess-bar" role="status">
                <span>Guessed names are grey and not used until you accept them. Click one to fix it.</span>
                <div className="row-buttons">
                  <button type="button" className="small" onClick={() => setRecipients((r) => (r.nameGuessed ? { ...r, nameGuessed: undefined } : r))}>
                    Accept {guessed} guess{guessed > 1 ? 'es' : ''}
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => setRecipients((r) => (r.nameGuessed ? { ...r, name: undefined, nameGuessed: undefined } : r))}
                  >
                    Remove guesses
                  </button>
                </div>
              </div>
            )}
            <RecipientList
              recipients={c.recipients}
              onRemove={(email) => update((cur) => ({ ...cur, recipients: cur.recipients.filter((r) => r.email !== email) }))}
              onRename={(email, name) =>
                setRecipients((r) => (r.email === email ? { ...r, name: cleanName(name), nameGuessed: undefined } : r))
              }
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

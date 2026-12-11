import { useState } from 'react';
import type { Recipient, RecipientState } from '../../types';

export const STATE_LABELS: Record<RecipientState, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  sent: 'Sent',
  failed: 'Failed',
  needs_review: 'Needs review',
  skipped: 'Skipped',
};

/** The recipient's name; click to edit it when onRename is given. */
function NameField({ r, onRename }: { r: Recipient; onRename?: (email: string, name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const editable = !!onRename && r.state !== 'in_progress' && r.state !== 'sent';

  if (editing && onRename) {
    const save = () => {
      setEditing(false);
      if (value.trim() !== (r.name ?? '') || r.nameGuessed) onRename(r.email, value);
    };
    return (
      <input
        className="r-name-input"
        autoFocus
        value={value}
        aria-label={`Name for ${r.email}`}
        placeholder="Name"
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') setEditing(false);
        }}
      />
    );
  }
  if (!editable) return r.name && !r.nameGuessed ? <span className="r-name">{r.name}</span> : null;
  const open = () => {
    setValue(r.name ?? '');
    setEditing(true);
  };
  if (!r.name) {
    return (
      <button type="button" className="r-name add" onClick={open} aria-label={`Add a name for ${r.email}`}>
        + name
      </button>
    );
  }
  return (
    <button
      type="button"
      className={`r-name${r.nameGuessed ? ' guess' : ''}`}
      onClick={open}
      title={r.nameGuessed ? 'Guessed from the address, not used yet. Click to fix it, or accept the guesses above.' : 'Click to edit the name'}
      aria-label={`${r.nameGuessed ? 'Guessed name' : 'Name'} ${r.name} for ${r.email}, edit`}
    >
      {r.name}
    </button>
  );
}

export function RecipientList({
  recipients,
  onRemove,
  onRename,
  onResolve,
}: {
  recipients: Recipient[];
  onRemove?: (email: string) => void;
  /** Lets the user type, fix or accept a name. An empty name removes it. */
  onRename?: (email: string, name: string) => void;
  /** For Needs-review recipients: user confirms whether Zoho actually sent it. */
  onResolve?: (email: string, wasSent: boolean) => void;
}) {
  if (!recipients.length) return <p className="hint">No recipients yet.</p>;
  return (
    <ul className="recipient-list">
      {recipients.map((r) => (
        <li key={r.email}>
          <div className="r-main">
            <span className="r-email">
              <NameField r={r} onRename={onRename} />
              <span className="r-addr">{r.email}</span>
            </span>
            <span className={`chip chip-${r.state}`}>{STATE_LABELS[r.state]}</span>
            {onRemove && r.state === 'pending' && (
              <button type="button" className="icon-btn small" aria-label={`Remove ${r.email}`} onClick={() => onRemove(r.email)}>
                ×
              </button>
            )}
          </div>
          {r.note && <div className="r-note">{r.note}</div>}
          {onResolve && r.state === 'needs_review' && (
            <div className="r-actions">
              <span className="hint">Check Zoho's Sent folder, then:</span>
              <button type="button" className="secondary small" onClick={() => onResolve(r.email, true)}>
                It was sent
              </button>
              <button type="button" className="secondary small" onClick={() => onResolve(r.email, false)}>
                Not sent, send again
              </button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

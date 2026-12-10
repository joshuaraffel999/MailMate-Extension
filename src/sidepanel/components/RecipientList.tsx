import type { Recipient, RecipientState } from '../../types';

export const STATE_LABELS: Record<RecipientState, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  sent: 'Sent',
  failed: 'Failed',
  needs_review: 'Needs review',
  skipped: 'Skipped',
};

export function RecipientList({
  recipients,
  onRemove,
  onResolve,
}: {
  recipients: Recipient[];
  onRemove?: (email: string) => void;
  /** For Needs-review recipients: user confirms whether Zoho actually sent it. */
  onResolve?: (email: string, wasSent: boolean) => void;
}) {
  if (!recipients.length) return <p className="hint">No recipients yet.</p>;
  return (
    <ul className="recipient-list">
      {recipients.map((r) => (
        <li key={r.email}>
          <div className="r-main">
            <span className="r-email">{r.email}</span>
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

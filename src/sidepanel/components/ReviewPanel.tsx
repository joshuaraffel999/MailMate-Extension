import { sanitizeHtml, textToHtml } from '../../campaign/rich-text';
import { useState } from 'react';
import type { Campaign } from '../../types';
import { effectiveCap, formatBytes, intervalRange, timeZoneName } from '../../campaign/limits';
import { fmtMinutes, formatInterval } from '../hooks';

/** Exact preview + explicit confirmation before a campaign starts (spec §5 steps 8-9, §6.5). */
export function ReviewPanel({
  campaign,
  onConfirm,
  onCancel,
  busy,
  error,
}: {
  campaign: Campaign;
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
  error: string | null;
}) {
  const [agreed, setAgreed] = useState(false);
  const pending = campaign.recipients.filter((r) => r.state === 'pending');
  const s = campaign.sending;

  return (
    <div className="review" role="dialog" aria-modal="true" aria-labelledby="review-h">
      <div className="review-inner">
        <h2 id="review-h">Review before starting</h2>

        <dl className="kv">
          <dt>Recipients</dt>
          <dd>{pending.length} pending, one separate email each</dd>
          <dt>Send method</dt>
          <dd>{s.method === 'manual' ? 'Manual: you click Send in Zoho for each email' : 'Automatic'}</dd>
          <dt>Attachments</dt>
          <dd>
            {campaign.attachments?.length
              ? `${campaign.attachments.map((f) => f.name).join(', ')} (${formatBytes(campaign.attachments.reduce((n, f) => n + f.size, 0))})`
              : 'None'}
          </dd>
          <dt>Daily cap</dt>
          <dd>{effectiveCap(s)} per rolling 24 hours</dd>
          <dt>Interval</dt>
          <dd>
            {s.intervalRandom
              ? `Random, ${fmtMinutes(intervalRange(s).min)} – ${fmtMinutes(intervalRange(s).max)} minutes each time`
              : formatInterval(s.intervalSeconds)}
          </dd>
          <dt>Window</dt>
          <dd>{s.windowEnabled ? `${s.windowStart} to ${s.windowEnd} (${timeZoneName()})` : 'Any time'}</dd>
          <dt>From</dt>
          <dd>The account selected in Zoho's composer</dd>
        </dl>

        <h3 className="step">Exact message (first recipient)</h3>
        <div className="mail-preview">
          <div>
            <span className="muted">To:</span> {pending[0]?.email ?? '—'}
          </div>
          <div>
            <span className="muted">Subject:</span> {campaign.subject}
          </div>
          <div className="mail-body" dangerouslySetInnerHTML={{ __html: sanitizeHtml(campaign.bodyHtml || textToHtml(campaign.body)) }} />
        </div>

        <label className="check">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          These recipients expect or have agreed to receive this email from me, and this is not bulk marketing.
        </label>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <div className="row-buttons">
          <button type="button" onClick={onConfirm} disabled={!agreed || busy}>
            {busy ? 'Starting…' : 'Confirm and start'}
          </button>
          <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
            Back
          </button>
        </div>
        <p className="hint small">Keep the Zoho Mail tab open. MailMate stops on any Zoho warning or security check.</p>
      </div>
    </div>
  );
}

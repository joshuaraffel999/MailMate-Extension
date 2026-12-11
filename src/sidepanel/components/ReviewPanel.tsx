import { sanitizeHtml, textToHtml } from '../../campaign/rich-text';
import { useState } from 'react';
import type { Campaign } from '../../types';
import { effectiveCap, formatBytes, intervalRange, timeZoneName } from '../../campaign/limits';
import { fmtMinutes, formatInterval } from '../hooks';
import { fillHtml, fillText, hasNameToken, recipientName } from '../../campaign/personalize';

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
  const [index, setIndex] = useState(0);
  const [showMissing, setShowMissing] = useState(false);
  const pending = campaign.recipients.filter((r) => r.state === 'pending');
  const s = campaign.sending;

  const bodyHtml = campaign.bodyHtml || textToHtml(campaign.body);
  const usesName = hasNameToken(campaign.subject) || hasNameToken(bodyHtml);
  const missing = pending.filter((r) => !recipientName(r, campaign.nameFormat));
  const unacceptedGuesses = missing.filter((r) => r.name && r.nameGuessed).length;
  const anyNames = pending.some((r) => recipientName(r, campaign.nameFormat));
  const fallback = campaign.nameFallback.trim();

  const i = Math.min(index, Math.max(0, pending.length - 1));
  const current = pending[i];
  const name = current ? recipientName(current, campaign.nameFormat) : undefined;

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

        {usesName && missing.length > 0 && (
          <div className="warn-box" role="status">
            {missing.length} recipient{missing.length > 1 ? 's have' : ' has'} no name
            {fallback ? <> and will get “{fallback}” instead.</> : <>: the name will be left out of their email.</>}
            {unacceptedGuesses > 0 && ` This includes ${unacceptedGuesses} guessed name${unacceptedGuesses > 1 ? 's' : ''} you have not accepted yet.`}{' '}
            <button type="button" className="link accent" onClick={() => setShowMissing(!showMissing)}>
              {showMissing ? 'Hide them' : 'Show them'}
            </button>
            {showMissing && (
              <ul>
                {missing.slice(0, 20).map((r) => (
                  <li key={r.email}>{r.email}</li>
                ))}
                {missing.length > 20 && <li>…and {missing.length - 20} more</li>}
              </ul>
            )}
          </div>
        )}
        {!usesName && anyNames && (
          <div className="warn-box" role="status">
            Your recipients have names, but the message does not use them. Add <code>{'{Name}'}</code> with the + Name button to greet each one by name.
          </div>
        )}

        <div className="preview-nav">
          <h3 className="step">Exact message</h3>
          {pending.length > 1 && (
            <div className="row-buttons">
              <button type="button" className="secondary small" aria-label="Previous recipient" disabled={i === 0} onClick={() => setIndex(i - 1)}>
                ‹
              </button>
              <span className="count">
                {i + 1} of {pending.length}
              </span>
              <button
                type="button"
                className="secondary small"
                aria-label="Next recipient"
                disabled={i >= pending.length - 1}
                onClick={() => setIndex(i + 1)}
              >
                ›
              </button>
            </div>
          )}
        </div>
        <div className="mail-preview">
          <div>
            <span className="muted">To:</span> {current?.email ?? '—'}
            {usesName && current && <span className="muted"> · {name ? `name: ${name}` : 'no name'}</span>}
          </div>
          <div>
            <span className="muted">Subject:</span> {fillText(campaign.subject, name, campaign.nameFallback)}
          </div>
          <div className="mail-body" dangerouslySetInnerHTML={{ __html: sanitizeHtml(fillHtml(bodyHtml, name, campaign.nameFallback)) }} />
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

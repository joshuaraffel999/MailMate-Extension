import { useState } from 'react';
import type { ActivityEntry, Campaign, CampaignStatus } from '../../types';
import { effectiveCap, sendsInLastDay, timeZoneName } from '../../campaign/limits';
import { control, request, useNow } from '../hooks';
import { RecipientList } from './RecipientList';
import { METHOD_HINT, MethodSwitch } from './SendingSection';

const STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: 'Draft',
  running: 'Running',
  paused: 'Paused',
  stopped: 'Stopped',
  completed: 'Completed',
  blocked: 'Blocked',
};

function fmtTime(t: number) {
  return new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function countdown(ms: number) {
  if (ms <= 0) return 'now';
  const s = Math.round(ms / 1000);
  if (s < 60) return `in ${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `in ${m}m ${s % 60}s`;
  return `in ${Math.floor(m / 60)}h ${m % 60}m`;
}

export function RunView({
  campaign,
  activity,
  history,
  onResolve,
  onEdit,
  onNew,
}: {
  campaign: Campaign;
  activity: ActivityEntry[];
  history: number[];
  onResolve: (email: string, wasSent: boolean) => void;
  onEdit: () => void;
  onNew: () => void;
}) {
  const now = useNow(1_000);
  const [error, setError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showList, setShowList] = useState(false);

  const c = campaign;
  const count = (st: string) => c.recipients.filter((r) => r.state === st).length;
  const total = c.recipients.length;
  const sent = count('sent');
  const done = total - count('pending') - count('in_progress');
  const cap = effectiveCap(c.sending);
  const last24 = sendsInLastDay(history, now);

  async function ask(msg: Parameters<typeof request>[0]) {
    setBusy(true);
    setError(null);
    const r = await request(msg);
    if (!r.ok) setError(r.error);
    setBusy(false);
  }

  async function run(type: 'panel:pause' | 'panel:resume' | 'panel:stop') {
    setBusy(true);
    setError(null);
    const r = await control(type);
    if (!r.ok) setError(r.error);
    setBusy(false);
    setConfirmStop(false);
  }

  const running = c.status === 'running';
  const canResume = c.status === 'paused' || c.status === 'blocked';
  const finished = c.status === 'stopped' || c.status === 'completed';
  const wait = c.awaitingUser;
  const recipients = c.recipients.map((r) =>
    wait?.phase === 'ready' && r.email === wait.email && r.state === 'in_progress' ? { ...r, note: 'Waiting for you to click Send in Zoho' } : r,
  );

  return (
    <>
      <section className={`card status-card status-${c.status}`} aria-live="polite">
        <div className="card-title-row">
          <span className="card-title">
            {running && <span className="pulse" aria-hidden="true" />}
            {STATUS_LABELS[c.status]}
          </span>
          {running && <span className="badge">{c.sending.method === 'manual' ? 'Manual sending' : 'Automation active'}</span>}
        </div>
        {!finished && (
          <div className="method-row">
            <span className="field-label">Send method</span>
            <MethodSwitch value={c.sending.method} disabled={busy} onChange={(method) => void ask({ type: 'panel:setMethod', method })} />
            <p className="hint small">
              {METHOD_HINT[c.sending.method]}
              {c.activeJobId && !wait ? ' A change applies from the next recipient.' : ''}
            </p>
          </div>
        )}
        {c.statusReason && !wait && <p className={c.status === 'blocked' ? 'error' : 'hint'}>{c.statusReason}</p>}
        {running && c.nextActionAt && !c.activeJobId && !wait && (
          <p className="hint">
            Next send {countdown(c.nextActionAt - now)} ({fmtTime(c.nextActionAt)}){c.sending.intervalRandom ? ' · random interval' : ''}
          </p>
        )}

        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div className="progress-bar" style={{ width: total ? `${(done / total) * 100}%` : '0%' }} />
        </div>
        <p className="hint small">
          {done} of {total} processed
        </p>

        <div className="stat-grid">
          <div>
            <b>{sent}</b>
            <span>Sent</span>
          </div>
          <div>
            <b>{count('pending')}</b>
            <span>Pending</span>
          </div>
          <div>
            <b>{count('failed')}</b>
            <span>Failed</span>
          </div>
          <div>
            <b>{count('needs_review')}</b>
            <span>Needs review</span>
          </div>
          <div>
            <b>
              {last24}/{cap}
            </b>
            <span>Last 24h</span>
          </div>
          <div>
            <b>{Math.max(0, cap - last24)}</b>
            <span>Allowance left</span>
          </div>
        </div>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <div className="row-buttons">
          {running && (
            <button type="button" onClick={() => run('panel:pause')} disabled={busy}>
              Pause
            </button>
          )}
          {canResume && (
            <button type="button" onClick={() => run('panel:resume')} disabled={busy || count('pending') === 0}>
              Resume
            </button>
          )}
          {(running || canResume) &&
            (confirmStop ? (
              <>
                <button type="button" className="danger" onClick={() => run('panel:stop')} disabled={busy}>
                  Confirm stop
                </button>
                <button type="button" className="secondary" onClick={() => setConfirmStop(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="secondary" onClick={() => setConfirmStop(true)} disabled={busy}>
                Stop
              </button>
            ))}
          {finished && (
            <>
              <button type="button" onClick={onEdit}>
                Edit campaign
              </button>
              <button type="button" className="secondary" onClick={onNew}>
                New campaign
              </button>
            </>
          )}
        </div>
      </section>

      {wait && (
        <section className={`card manual-card${wait.phase === 'not_sent' ? ' not-sent' : ''}`} aria-live="polite">
          <span className="card-title">{wait.phase === 'ready' ? '✉ Ready for you to send' : 'Not sent'}</span>
          <dl className="kv">
            <dt>To</dt>
            <dd>{wait.email}</dd>
            <dt>Subject</dt>
            <dd>{c.subject}</dd>
          </dl>
          <p className="hint">
            {wait.phase === 'ready'
              ? `Check the email in Zoho and click Send. Waiting since ${fmtTime(wait.since)}.`
              : wait.message}
          </p>
          <div className="row-buttons">
            {wait.phase === 'ready' ? (
              <button type="button" onClick={() => void ask({ type: 'panel:focusZoho' })} disabled={busy}>
                Go to Zoho
              </button>
            ) : (
              <button type="button" onClick={() => void ask({ type: 'panel:manual', action: 'retry' })} disabled={busy}>
                Prepare again
              </button>
            )}
            <button type="button" className="secondary" onClick={() => void ask({ type: 'panel:manual', action: 'markSent' })} disabled={busy}>
              {wait.phase === 'ready' ? 'I sent it' : 'Mark as sent'}
            </button>
            <button type="button" className="secondary" onClick={() => void ask({ type: 'panel:manual', action: 'skip' })} disabled={busy}>
              Skip this recipient
            </button>
          </div>
        </section>
      )}

      {count('needs_review') > 0 && !running && (
        <section className="card warn-card">
          <span className="card-title">Needs your review</span>
          <RecipientList recipients={c.recipients.filter((r) => r.state === 'needs_review')} onResolve={onResolve} />
        </section>
      )}

      <section className="card">
        <div className="card-title-row">
          <span className="card-title">Recipients</span>
          <button type="button" className="link accent" onClick={() => setShowList(!showList)}>
            {showList ? 'Hide' : 'Show'}
          </button>
        </div>
        {showList && <RecipientList recipients={recipients} />}
      </section>

      <section className="card">
        <span className="card-title">Activity</span>
        <p className="hint small">Times in {timeZoneName()}. Message content is not logged.</p>
        <ul className="activity">
          {activity
            .slice()
            .reverse()
            .slice(0, 100)
            .map((a, i) => (
              <li key={i} className={`act-${a.outcome}`}>
                <div className="act-head">
                  <span>{fmtTime(a.at)}</span>
                  <span className={`chip chip-${a.outcome === 'blocked' ? 'failed' : a.outcome}`}>{a.outcome.replace('_', ' ')}</span>
                </div>
                {a.email && <div className="act-email">{a.email}</div>}
                {a.message && <div className="r-note">{a.message}</div>}
              </li>
            ))}
          {activity.length === 0 && <li className="hint">No activity yet.</li>}
        </ul>
      </section>
    </>
  );
}

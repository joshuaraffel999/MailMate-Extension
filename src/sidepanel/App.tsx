import { useEffect, useRef, useState } from 'react';
import type { Campaign } from '../types';
import {
  clearCampaignData,
  getCampaign,
  logActivity,
  newCampaign,
  recordConfirmedSend,
  saveCampaign,
} from '../storage/local-storage';
import { validateSending } from '../campaign/limits';
import { control, useActivity, useCampaign, useSendHistory, useZohoStatus } from './hooks';
import { Header } from './components/Header';
import { RecipientsSection } from './components/RecipientsSection';
import { MessageSection } from './components/MessageSection';
import { SendingSection } from './components/SendingSection';
import { ReviewPanel } from './components/ReviewPanel';
import { RunView } from './components/RunView';
import { DiagnosticsCard } from './components/DiagnosticsCard';

export function App() {
  const zoho = useZohoStatus();
  const stored = useCampaign();
  const activity = useActivity();
  const history = useSendHistory();

  const [draft, setDraft] = useState<Campaign | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const saveTimer = useRef<number | undefined>(undefined);

  // The editor owns a local copy while the campaign is a draft; re-sync when
  // the stored campaign changes identity or status.
  useEffect(() => {
    if (!stored) return;
    setDraft((d) => (!d || d.id !== stored.id || d.status !== stored.status || stored.status !== 'draft' ? stored : d));
  }, [stored]);

  function update(fn: (c: Campaign) => Campaign) {
    setDraft((d) => {
      if (!d || d.status !== 'draft') return d;
      const next = fn(d);
      clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void saveCampaign(next), 300);
      return next;
    });
  }

  if (!draft) return <main className="loading">Loading…</main>;

  const isDraft = draft.status === 'draft';
  const pendingCount = draft.recipients.filter((r) => r.state === 'pending').length;
  const startBlocker =
    zoho.connection !== 'connected'
      ? 'Open Zoho Mail and keep the tab open.'
      : !pendingCount
        ? 'Add at least one recipient.'
        : !draft.subject.trim()
          ? 'Enter a subject.'
          : !draft.body.trim()
            ? 'Enter the email body.'
            : validateSending(draft.sending);

  async function confirmStart() {
    if (!draft) return;
    setStarting(true);
    setStartError(null);
    clearTimeout(saveTimer.current);
    await saveCampaign(draft);
    const r = await control('panel:start');
    setStarting(false);
    if (r.ok) setReviewing(false);
    else setStartError(r.error);
  }

  async function resolve(email: string, wasSent: boolean) {
    const c = await getCampaign();
    if (c.status === 'running') return;
    const r = c.recipients.find((x) => x.email === email && x.state === 'needs_review');
    if (!r) return;
    const now = Date.now();
    r.state = wasSent ? 'sent' : 'pending';
    r.note = wasSent ? 'Marked as sent by you after checking Zoho.' : undefined;
    r.updatedAt = now;
    if (wasSent) await recordConfirmedSend(now);
    await saveCampaign(c);
    await logActivity({
      at: now,
      email,
      subject: c.subject,
      outcome: 'info',
      message: wasSent ? 'You confirmed this message was sent.' : 'You confirmed this message was not sent; it is pending again.',
    });
  }

  async function backToEditor() {
    const c = await getCampaign();
    c.status = 'draft';
    c.statusReason = null;
    c.nextActionAt = null;
    await saveCampaign(c);
  }

  async function startNew() {
    await clearCampaignData();
    await saveCampaign(newCampaign());
  }

  return (
    <main>
      <Header connection={zoho.connection} settingsOpen={settingsOpen} onSettings={() => setSettingsOpen(!settingsOpen)} />

      {zoho.connection !== 'connected' && (
        <p className="banner">{zoho.raw?.detail ?? 'Open Zoho Mail (mail.zoho.com or Zoho Workplace) in a tab and keep it open.'}</p>
      )}

      {settingsOpen && (
        <>
          <DiagnosticsCard connected={zoho.connection === 'connected'} />
          <section className="card">
            <span className="card-title">Data</span>
            <p className="hint">Everything is stored only in this browser. Nothing is sent to any server.</p>
            {confirmClear ? (
              <div className="row-buttons">
                <span>Delete this campaign and its activity log?</span>
                <button
                  type="button"
                  className="danger small"
                  disabled={draft.status === 'running'}
                  onClick={async () => {
                    await startNew();
                    setConfirmClear(false);
                  }}
                >
                  Delete
                </button>
                <button type="button" className="secondary small" onClick={() => setConfirmClear(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className="link" disabled={draft.status === 'running'} onClick={() => setConfirmClear(true)}>
                Clear campaign data
              </button>
            )}
          </section>
        </>
      )}

      {isDraft ? (
        <>
          <div>
            <h1>New campaign</h1>
            <p className="hint small">Prepare and manage your email workflow.</p>
          </div>
          <RecipientsSection campaign={draft} update={update} />
          <MessageSection campaign={draft} update={update} />
          <SendingSection campaign={draft} update={update} />

          <div className="policy" role="note">
            <strong>Sending policy</strong>
            <p>
              The selected cap is a local limit, not a guaranteed Zoho sending allowance. Zoho does not allow bulk or
              marketing mail; provider restrictions must always be respected.
            </p>
          </div>

          <button
            type="button"
            className="primary-wide"
            disabled={!!startBlocker}
            onClick={() => {
              setStartError(null);
              setReviewing(true);
            }}
          >
            Start campaign
          </button>
          <p className="hint small center">{startBlocker ?? 'Review recipients and message before starting.'}</p>
        </>
      ) : (
        <RunView
          campaign={draft}
          activity={activity}
          history={history}
          onResolve={resolve}
          onEdit={backToEditor}
          onNew={startNew}
        />
      )}

      {reviewing && isDraft && (
        <ReviewPanel
          campaign={draft}
          busy={starting}
          error={startError}
          onConfirm={confirmStart}
          onCancel={() => setReviewing(false)}
        />
      )}
    </main>
  );
}

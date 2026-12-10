import { useState } from 'react';
import type { ComposerInspection, InspectResponse, Message } from '../../types';

/**
 * Spike tool: asks the Zoho tab to describe its open composer (structure only,
 * no field values) so supported selectors can be confirmed. Read-only.
 */
export function DiagnosticsCard({ connected }: { connected: boolean }) {
  const [report, setReport] = useState<ComposerInspection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function inspect() {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const msg: Message = { type: 'panel:inspectComposer' };
      const r = (await chrome.runtime.sendMessage(msg)) as InspectResponse;
      if (r.ok) setReport(r.report);
      else setError(r.error);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!report) return;
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(true);
  }

  const [logCopied, setLogCopied] = useState<string | null>(null);
  async function copyLastRun() {
    const r = await chrome.storage.local.get('lastRun');
    const run = r.lastRun as { at: number; outcome: string; log: string[] } | undefined;
    if (!run) {
      setLogCopied('No send attempt recorded yet.');
      return;
    }
    await navigator.clipboard.writeText(
      `MailMate last run ${new Date(run.at).toISOString()} outcome=${run.outcome}\n${run.log.join('\n')}`,
    );
    setLogCopied('Copied. Addresses are replaced by <recipient>/<email>.');
  }

  const found = report
    ? (['to', 'subject', 'body', 'send'] as const).map((role) => ({
        role,
        count: report.candidates.filter((c) => c.role === role).length,
      }))
    : [];

  return (
    <section className="card" aria-labelledby="diag-h">
      <h2 id="diag-h">Composer diagnostics</h2>
      <p className="hint">
        Open <em>New Mail</em> in Zoho, then run the inspection. It only reads the composer's structure. It does not
        read field contents or send anything.
      </p>
      <button type="button" onClick={inspect} disabled={busy || !connected}>
        {busy ? 'Inspecting…' : 'Inspect composer'}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <>
          <ul className="checklist">
            {found.map((f) => (
              <li key={f.role} className={f.count ? 'ok' : 'missing'}>
                {f.role}: {f.count ? `${f.count} candidate${f.count > 1 ? 's' : ''}` : 'not found'}
              </li>
            ))}
          </ul>
          {report.notes.length > 0 && (
            <ul className="notes">
              {report.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <button type="button" className="secondary" onClick={copy}>
            {copied ? 'Copied' : 'Copy report (JSON)'}
          </button>
        </>
      )}
      <button type="button" className="secondary" onClick={copyLastRun}>
        Copy last run log
      </button>
      {logCopied && <p className="hint small">{logCopied}</p>}
    </section>
  );
}

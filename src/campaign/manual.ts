import type { ActivityOutcome, Campaign } from '../types';
import { nextDelayMs } from './limits';

// Manual send method: state changes for an email that waits for the user in
// Zoho. Pure functions on the campaign, so they can be tested without Chrome.

/** Recipient back to Pending and a "not sent" card for the user to decide. Mutates c. */
export function parkManual(c: Campaign, message: string, now = Date.now()) {
  const email = c.awaitingUser?.email ?? '';
  const r = c.recipients.find((x) => x.email === email && x.state === 'in_progress');
  if (r) {
    r.state = 'pending';
    r.note = undefined;
    r.updatedAt = now;
  }
  c.activeJobId = null;
  c.activeJobStartedAt = null;
  c.awaitingUser = { email, since: now, phase: 'not_sent', message };
}

export type ManualAction = 'retry' | 'markSent' | 'skip';

export type ManualResult =
  | { ok: false; error: string }
  | { ok: true; email: string; recordSend: boolean; log: { outcome: ActivityOutcome; message: string } };

/**
 * Applies the user's answer for a manual email. Mutates c. Clearing activeJobId
 * also tells a running watcher to stop.
 */
export function applyManualAction(c: Campaign, action: ManualAction, now = Date.now()): ManualResult {
  const a = c.awaitingUser;
  if (!a) return { ok: false, error: 'No email is waiting for you.' };
  if (action === 'retry' && a.phase !== 'not_sent') return { ok: false, error: 'The email is still open in Zoho.' };
  const r = c.recipients.find((x) => x.email === a.email);
  c.awaitingUser = null;
  c.activeJobId = null;
  c.activeJobStartedAt = null;
  c.statusReason = null;

  if (action === 'markSent') {
    if (r) Object.assign(r, { state: 'sent', note: 'Marked as sent by you.', updatedAt: now });
    c.nextActionAt = now + nextDelayMs(c.sending);
    return { ok: true, email: a.email, recordSend: true, log: { outcome: 'sent', message: 'You confirmed this email was sent.' } };
  }
  if (action === 'skip') {
    if (r) Object.assign(r, { state: 'skipped', note: 'Skipped by you.', updatedAt: now });
    return {
      ok: true,
      email: a.email,
      recordSend: false,
      log: { outcome: 'info', message: 'Skipped by you. Close the open email in Zoho if it is still there.' },
    };
  }
  if (r) Object.assign(r, { state: 'pending', note: undefined, updatedAt: now });
  return { ok: true, email: a.email, recordSend: false, log: { outcome: 'info', message: 'You asked MailMate to prepare this email again.' } };
}

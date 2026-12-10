import { describe, expect, it } from 'vitest';
import { applyManualAction, parkManual } from '../src/campaign/manual';
import { DEFAULT_SENDING, type Campaign } from '../src/types';

function campaign(phase: 'ready' | 'not_sent'): Campaign {
  return {
    id: 'c1',
    name: '',
    subject: 'Hello',
    body: 'Hi',
    bodyHtml: '<div>Hi</div>',
    recipients: [
      { email: 'a@x.com', state: 'sent' },
      { email: 'b@x.com', state: phase === 'ready' ? 'in_progress' : 'pending' },
      { email: 'c@x.com', state: 'pending' },
    ],
    invalidEntries: [],
    duplicatesRemoved: 0,
    sending: { ...DEFAULT_SENDING, method: 'manual', intervalSeconds: 60 },
    status: 'running',
    statusReason: 'Waiting for you',
    nextActionAt: null,
    activeJobId: phase === 'ready' ? 'job1' : null,
    activeJobStartedAt: phase === 'ready' ? 1 : null,
    awaitingUser: { email: 'b@x.com', since: 1, phase, message: null },
    createdAt: 0,
  };
}

describe('manual send method', () => {
  it('parks a waiting email as not sent and frees the job', () => {
    const c = campaign('ready');
    parkManual(c, 'Paused while open', 100);
    expect(c.recipients[1].state).toBe('pending');
    expect(c.activeJobId).toBeNull();
    expect(c.awaitingUser).toEqual({ email: 'b@x.com', since: 100, phase: 'not_sent', message: 'Paused while open' });
  });

  it('mark as sent records the send and starts the interval', () => {
    const c = campaign('ready');
    const r = applyManualAction(c, 'markSent', 1_000);
    expect(r).toMatchObject({ ok: true, recordSend: true, email: 'b@x.com' });
    expect(c.recipients[1].state).toBe('sent');
    expect(c.nextActionAt).toBe(61_000);
    expect(c.awaitingUser).toBeNull();
    expect(c.activeJobId).toBeNull();
  });

  it('skip marks the recipient skipped without recording a send', () => {
    const c = campaign('not_sent');
    const r = applyManualAction(c, 'skip', 1_000);
    expect(r).toMatchObject({ ok: true, recordSend: false });
    expect(c.recipients[1].state).toBe('skipped');
    expect(c.nextActionAt).toBeNull();
  });

  it('prepare again only after the email was closed', () => {
    const open = campaign('ready');
    expect(applyManualAction(open, 'retry')).toMatchObject({ ok: false });
    expect(open.awaitingUser).not.toBeNull();

    const closed = campaign('not_sent');
    expect(applyManualAction(closed, 'retry')).toMatchObject({ ok: true, recordSend: false });
    expect(closed.recipients[1].state).toBe('pending');
    expect(closed.awaitingUser).toBeNull();
  });

  it('refuses when nothing is waiting', () => {
    const c = campaign('ready');
    c.awaitingUser = null;
    expect(applyManualAction(c, 'markSent')).toEqual({ ok: false, error: 'No email is waiting for you.' });
  });
});

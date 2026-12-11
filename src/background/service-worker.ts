import { textToHtml } from '../campaign/rich-text';
import { fillHtml, fillText, hasNameToken, recipientName } from '../campaign/personalize';
import {
  jobTimeoutMs,
  type Campaign,
  type ControlResponse,
  type InspectResponse,
  type RecipientState,
  type Message,
  type SendMethod,
  type PingReply,
  type SendJob,
  type SendOutcome,
  type SendStep,
  type StepReply,
  type ZohoStatus,
} from '../types';
import {
  getCampaign,
  getMailFrame,
  getSendHistory,
  getZohoStatus,
  logActivity,
  recordConfirmedSend,
  saveCampaign,
  setMailFrame,
  setZohoStatus,
} from '../storage/local-storage';
import { applyManualAction, parkManual, type ManualAction } from '../campaign/manual';
import { readChunk } from '../storage/attachments';
import { capAvailableAt, effectiveCap, nextDelayMs, validateSending, windowOpensAt } from '../campaign/limits';

// Service worker: message routing, Zoho tab tracking, and the campaign engine.
// MV3 workers can be suspended at any moment, so every step is persisted and
// timing uses chrome.alarms, never long-lived in-memory timers.

const TICK_ALARM = 'mailmate-tick';
const WATCHDOG_ALARM = 'mailmate-watchdog';
const MAIL_FRAME_STALE_MS = 90_000;

// ---------- Serialisation: one engine operation at a time ----------
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

// ---------- Lifecycle ----------
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
  void serial(recoverAfterRestart);
});
chrome.runtime.onStartup.addListener(() => void serial(recoverAfterRestart));

/** Spec §11: after a restart, never continue automatically. */
async function recoverAfterRestart() {
  const c = await getCampaign();
  let changed = false;
  if (c.awaitingUser?.phase === 'ready') {
    // Manual email was waiting in Zoho: the user decides whether it went out.
    parkManual(c, 'The browser or extension restarted while the email was waiting in Zoho. If you sent it, choose Mark as sent.');
    changed = true;
  }
  if (c.activeJobId) {
    for (const r of c.recipients) {
      if (r.state === 'in_progress') {
        r.state = 'needs_review';
        r.note = 'Browser or extension restarted during this send. Check the Sent folder.';
        r.updatedAt = Date.now();
        await logActivity({ at: Date.now(), email: r.email, subject: c.subject, outcome: 'needs_review', message: r.note });
      }
    }
    c.activeJobId = null;
    c.activeJobStartedAt = null;
    changed = true;
  }
  if (c.status === 'running') {
    c.status = 'paused';
    c.statusReason = 'Paused because the browser or extension restarted. Press Resume to continue.';
    c.nextActionAt = null;
    changed = true;
  }
  if (changed) await saveCampaign(c);
  await chrome.alarms.clearAll();
}

// ---------- Messages ----------
chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
  switch (msg.type) {
    case 'zoho:status': {
      if (sender.tab?.id == null) return false;
      const u = sender.tab.url ? new URL(sender.tab.url) : null;
      const status: ZohoStatus = {
        ...msg.status,
        tabId: sender.tab.id,
        url: u ? u.origin + u.pathname : null,
        updatedAt: Date.now(),
      };
      void setZohoStatus(status);
      return false;
    }
    case 'zoho:mailFrame':
      if (sender.tab?.id != null && sender.frameId != null) {
        void setMailFrame({ tabId: sender.tab.id, frameId: sender.frameId, updatedAt: Date.now() });
      }
      return false;
    case 'panel:inspectComposer':
      void inspectViaTab().then(sendResponse);
      return true;
    case 'panel:start':
      void serial(startCampaign).then(sendResponse);
      return true;
    case 'panel:resume':
      void serial(resumeCampaign).then(sendResponse);
      return true;
    case 'panel:pause':
      void serial(() => haltCampaign('paused', 'Paused by you.')).then(sendResponse);
      return true;
    case 'panel:stop':
      void serial(() => haltCampaign('stopped', 'Stopped by you. No further messages will be sent.')).then(sendResponse);
      return true;
    case 'panel:setMethod':
      void serial(() => setMethod(msg.method)).then(sendResponse);
      return true;
    case 'panel:focusZoho':
      void focusZoho().then(sendResponse);
      return true;
    case 'panel:manual':
      void serial(() => manualAction(msg.action)).then(sendResponse);
      return true;
    case 'content:attachmentChunk':
      // Only Zoho frames of this extension's content script ask for chunks.
      if (sender.id !== chrome.runtime.id || !sender.tab) return false;
      void readChunk(msg.id, msg.index)
        .then((r) => sendResponse(r ? { ok: true, ...r } : { ok: false, error: 'The attachment is missing. Attach it again in MailMate.' }))
        .catch((e) => sendResponse({ ok: false, error: String(e) }));
      return true;
    case 'panel:probe':
      void probeZoho().then(() => sendResponse({ ok: true }));
      return true;
    default:
      return false;
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TICK_ALARM) void serial(tick);
  if (alarm.name === WATCHDOG_ALARM) void serial(watchdog);
});

// ---------- Zoho tab helpers ----------
async function findZohoTabId(): Promise<number | null> {
  const s = await getZohoStatus();
  if (s?.tabId != null) {
    try {
      await chrome.tabs.get(s.tabId);
      return s.tabId;
    } catch {
      /* tab gone */
    }
  }
  const tabs = await chrome.tabs.query({ url: ['https://mail.zoho.com/*', 'https://workplace.zoho.com/*'] });
  return tabs[0]?.id ?? null;
}

async function inspectViaTab(): Promise<InspectResponse> {
  const frame = await getMailFrame();
  const tabId = frame?.tabId ?? (await findZohoTabId());
  if (tabId == null) return { ok: false, error: 'No Zoho Mail tab found. Open Zoho Mail first.' };
  try {
    const msg: Message = { type: 'content:inspectComposer' };
    const opts = frame && Date.now() - frame.updatedAt < MAIL_FRAME_STALE_MS ? { frameId: frame.frameId } : undefined;
    const r = (await chrome.tabs.sendMessage(tabId, msg, opts ?? {})) as InspectResponse | undefined;
    return r ?? { ok: false, error: 'No response from the Zoho tab. Reload it and try again.' };
  } catch (e) {
    return { ok: false, error: `Could not reach the Zoho tab (${String(e)}). Reload it and try again.` };
  }
}

const PING_TIMEOUT_MS = 5_000;
const ASLEEP =
  'The Zoho tab is not responding (Chrome may have put it to sleep). Click the Zoho tab once to wake it, then press Resume.';

class Timeout extends Error {}
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Timeout()), ms))]);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Checks the Zoho tab directly instead of trusting heartbeats, which Chrome
 * slows to about one a minute in a hidden tab. Updates the stored status.
 * Returns a reason if Zoho is not ready for sending.
 */
async function probeZoho(): Promise<string | null> {
  const tabId = await findZohoTabId();
  if (tabId == null) return 'Zoho Mail tab not detected. Open Zoho Mail and keep the tab open.';
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return 'Zoho Mail tab not detected. Open Zoho Mail and keep the tab open.';
  }
  if (tab.discarded) return 'Chrome unloaded the Zoho tab to save memory. Click the Zoho tab to reload it, then press Resume.';
  if ((tab as chrome.tabs.Tab & { frozen?: boolean }).frozen) return ASLEEP;

  let top: PingReply | undefined;
  try {
    top = (await withTimeout(chrome.tabs.sendMessage(tabId, { type: 'content:ping' } satisfies Message, { frameId: 0 }), PING_TIMEOUT_MS)) as
      | PingReply
      | undefined;
  } catch (e) {
    return e instanceof Timeout ? ASLEEP : 'MailMate cannot reach the Zoho tab. Reload the Zoho tab, then try again.';
  }
  if (!top?.status) return 'MailMate cannot reach the Zoho tab. Reload the Zoho tab, then try again.';
  const u = tab.url ? new URL(tab.url) : null;
  const status: ZohoStatus = { ...top.status, tabId, url: u ? u.origin + u.pathname : null, updatedAt: Date.now() };
  await setZohoStatus(status);

  if (status.connection === 'session_expired') return 'Zoho session expired. Sign in again.';
  if (status.connection === 'attention_required') return status.detail ?? 'Zoho needs your attention (security check).';
  if (status.connection !== 'connected') return status.detail ?? 'Zoho Mail view is not open.';

  // The frame that shows Mail: the top frame, or the sub-frame last seen by its heartbeat.
  const known = await getMailFrame();
  const candidates = top.hasMailUi ? [0] : [];
  if (known && known.tabId === tabId && known.frameId !== 0) candidates.unshift(known.frameId);
  for (const frameId of candidates) {
    try {
      const r = (await withTimeout(chrome.tabs.sendMessage(tabId, { type: 'content:ping' } satisfies Message, { frameId }), PING_TIMEOUT_MS)) as
        | PingReply
        | undefined;
      if (r?.hasMailUi) {
        await setMailFrame({ tabId, frameId, updatedAt: Date.now() });
        return null;
      }
    } catch (e) {
      if (e instanceof Timeout) return ASLEEP;
    }
  }
  return 'Zoho Mail view not found (no "New Mail" button). Click Mail in Zoho.';
}

// ---------- Keep the Zoho tab loaded while a campaign runs ----------
const NO_DISCARD_KEY = 'noDiscardTabId';

/** Asks Chrome not to unload the Zoho tab to save memory (standard tab setting). */
async function keepTabLoaded() {
  const s = await getZohoStatus();
  if (s?.tabId == null) return;
  try {
    await chrome.tabs.update(s.tabId, { autoDiscardable: false });
    await chrome.storage.session.set({ [NO_DISCARD_KEY]: s.tabId });
  } catch {
    /* tab gone */
  }
}

async function releaseTab() {
  const r = await chrome.storage.session.get(NO_DISCARD_KEY);
  const tabId = r[NO_DISCARD_KEY] as number | undefined;
  if (tabId == null) return;
  await chrome.storage.session.remove(NO_DISCARD_KEY);
  try {
    await chrome.tabs.update(tabId, { autoDiscardable: true });
  } catch {
    /* tab gone */
  }
}

// ---------- Engine ----------
function validateForStart(c: Campaign): string | null {
  if (!c.subject.trim()) return 'Enter a subject.';
  if (!c.body.trim()) return 'Enter the email body.';
  if (!c.recipients.some((r) => r.state === 'pending')) return 'No pending recipients.';
  if (hasNameToken(c.subject) && !fillText(c.subject, undefined, c.nameFallback).trim()) {
    return 'The subject is only {Name}: recipients without a name would get an empty subject. Set the word to use when there is no name.';
  }
  return validateSending(c.sending);
}

async function startCampaign(): Promise<ControlResponse> {
  const c = await getCampaign();
  if (c.status === 'running') return { ok: false, error: 'Campaign is already running.' };
  const invalid = validateForStart(c) ?? (await probeZoho());
  if (invalid) return { ok: false, error: invalid };
  c.status = 'running';
  c.statusReason = null;
  await saveCampaign(c);
  await keepTabLoaded();
  await logActivity({ at: Date.now(), email: null, subject: c.subject, outcome: 'info', message: 'Campaign started.' });
  await tick();
  return { ok: true };
}

async function resumeCampaign(): Promise<ControlResponse> {
  const c = await getCampaign();
  if (c.status !== 'paused' && c.status !== 'blocked') return { ok: false, error: 'Only a paused or blocked campaign can be resumed.' };
  if (c.activeJobId) return { ok: false, error: 'A send is still finishing. Wait a moment.' };
  const invalid = validateForStart(c) ?? (await probeZoho());
  if (invalid) return { ok: false, error: invalid };
  c.status = 'running';
  c.statusReason = null;
  await saveCampaign(c);
  await keepTabLoaded();
  await logActivity({ at: Date.now(), email: null, subject: c.subject, outcome: 'info', message: 'Campaign resumed.' });
  await tick();
  return { ok: true };
}

async function haltCampaign(status: 'paused' | 'stopped' | 'blocked', reason: string): Promise<ControlResponse> {
  const c = await getCampaign();
  if (c.status !== 'running' && !(status === 'stopped' && (c.status === 'paused' || c.status === 'blocked'))) {
    return { ok: false, error: `Campaign is ${c.status}.` };
  }
  c.status = status;
  c.statusReason = reason;
  c.nextActionAt = null;
  if (c.awaitingUser?.phase === 'ready') {
    // The filled email stays open in Zoho; stop watching it and let the user say what happened.
    parkManual(c, `${status === 'stopped' ? 'Stopped' : 'Paused'} while the email was open in Zoho. If you sent it, choose Mark as sent.`);
    await chrome.alarms.clear(WATCHDOG_ALARM);
  }
  await saveCampaign(c);
  await chrome.alarms.clear(TICK_ALARM);
  await releaseTab();
  // An in-flight job checks the campaign status right before clicking Send.
  await logActivity({ at: Date.now(), email: null, subject: c.subject, outcome: 'info', message: reason });
  return { ok: true };
}

async function scheduleTick(at: number) {
  await chrome.alarms.create(TICK_ALARM, { when: Math.max(at, Date.now() + 1_000) });
}

async function tick() {
  const c = await getCampaign();
  if (c.status !== 'running' || c.activeJobId || c.awaitingUser) return;
  const now = Date.now();

  // Interval since the last confirmed send.
  if (c.nextActionAt && c.nextActionAt > now + 1_000) {
    await scheduleTick(c.nextActionAt);
    return;
  }

  const pending = c.recipients.find((r) => r.state === 'pending');
  if (!pending) {
    c.status = 'completed';
    c.statusReason = 'All recipients processed.';
    c.nextActionAt = null;
    await saveCampaign(c);
    await releaseTab();
    await logActivity({ at: now, email: null, subject: c.subject, outcome: 'info', message: 'Campaign completed.' });
    return;
  }

  const windowAt = windowOpensAt(c.sending, now);
  if (windowAt) {
    c.nextActionAt = windowAt;
    c.statusReason = `Outside the sending window. Next send at ${new Date(windowAt).toLocaleString()}.`;
    await saveCampaign(c);
    await scheduleTick(windowAt);
    return;
  }

  const capAt = capAvailableAt(await getSendHistory(), effectiveCap(c.sending), now);
  if (capAt) {
    c.nextActionAt = capAt;
    c.statusReason = `Daily cap reached. Next send at ${new Date(capAt).toLocaleString()}.`;
    await saveCampaign(c);
    await scheduleTick(capAt);
    return;
  }

  const notReady = await probeZoho();
  if (notReady) {
    await haltCampaign('paused', `Paused: ${notReady}`);
    return;
  }
  const frame = (await getMailFrame())!;

  // Write-ahead: mark in progress before anything touches Zoho.
  const name = recipientName(pending, c.nameFormat);
  const job: SendJob = {
    jobId: crypto.randomUUID(),
    campaignId: c.id,
    email: pending.email,
    // {Name} is filled here, so Zoho gets a finished email and the checks compare against it.
    subject: fillText(c.subject, name, c.nameFallback),
    bodyHtml: fillHtml(c.bodyHtml || textToHtml(c.body), name, c.nameFallback),
    attachments: c.attachments ?? [],
  };
  const manual = c.sending.method === 'manual';
  pending.state = 'in_progress';
  pending.updatedAt = now;
  c.activeJobId = job.jobId;
  c.activeJobStartedAt = now;
  c.statusReason = manual ? `Preparing the email to ${pending.email}…` : `Sending to ${pending.email}…`;
  c.nextActionAt = null;
  await saveCampaign(c);
  await chrome.alarms.create(WATCHDOG_ALARM, { when: now + jobTimeoutMs(job.attachments ?? []) });

  // The job runs outside the serial queue so Pause/Stop stay responsive while it works.
  void runJob(job, frame, manual).then((outcome) => serial(() => handleResult(job.jobId, outcome)));
}

const STEP_TIMEOUT_MS = 15_000;

/**
 * Drives one send as short steps in the Zoho frame. All waiting happens here:
 * the worker's timers are not slowed down like those of a hidden tab.
 */
async function runJob(job: SendJob, frame: { tabId: number; frameId: number }, manual = false): Promise<SendOutcome> {
  let clicked = false;
  const call = async (step: SendStep, attempt?: number): Promise<StepReply> => {
    const msg: Message = { type: 'content:step', job, step, attempt };
    try {
      const r = (await withTimeout(chrome.tabs.sendMessage(frame.tabId, msg, { frameId: frame.frameId }), STEP_TIMEOUT_MS)) as StepReply | undefined;
      if (r) return r;
      throw new Error('no reply');
    } catch (e) {
      const asleep = e instanceof Timeout;
      return {
        kind: 'done',
        outcome: clicked
          ? {
              kind: 'needs_review',
              message: `The Zoho tab stopped responding after Send was clicked${asleep ? ' (Chrome may have put it to sleep)' : ''}. Check the Sent folder.`,
            }
          : { kind: 'failed', message: asleep ? ASLEEP : `Could not reach the Zoho tab: ${String(e)}. Reload the Zoho tab, then press Resume.` },
      };
    }
  };
  const stillActive = async () => (await getCampaign()).activeJobId === job.jobId;
  /** Calls a step until it says next (or the job ends), pausing between calls. */
  const until = async (step: SendStep, pauseMs: number, withAttempt = false): Promise<SendOutcome | null> => {
    for (let i = 0; i < 400; i++) {
      const r = await call(step, withAttempt ? i : undefined);
      if (r.kind === 'done') return r.outcome;
      if (r.kind === 'next') return null;
      if (!(await stillActive())) return { kind: 'aborted', message: 'Send ended early (timed out or campaign reset).' };
      await sleep(pauseMs);
    }
    return { kind: 'failed', message: `Step "${step}" did not finish.` };
  };

  const plan: [SendStep, number, number, boolean?][] = [
    // step, pause between retries, pause after it succeeds, pass attempt numbers
    ['open', 300, 0],
    ['locate', 300, 800], // let the editor finish initialising (signature, focus)
    ['fillTo', 300, 900], // give Zoho's address suggestions time to appear
    ['commit', 900, 0, true],
    ['fill', 300, 500],
    // Attach and wait for Zoho to finish uploading; the step answers "wait" until then.
    ...(job.attachments?.length ? [['attach', 1_000, 500] as [SendStep, number, number]] : []),
    ['verify', 300, 0],
    ...(manual ? [['arm', 300, 0] as [SendStep, number, number]] : [['send', 300, 500] as [SendStep, number, number]]),
  ];
  for (const [step, retry, after, withAttempt] of plan) {
    // From the Send step on, a lost reply may mean the mail went out: never retry it.
    if (step === 'send') clicked = true;
    const out = await until(step, retry, withAttempt);
    if (out) return out;
    if (after) await sleep(after);
  }
  if (manual) {
    await serial(() => markReady(job.jobId));
    return pollManual(job, frame);
  }
  const out = await until('sendCheck', 500);
  return out ?? { kind: 'needs_review', message: 'Send finished without a result. Check the Sent folder.' };
}

// ---------- Manual method ----------
const MANUAL_POLL_MS = 1_000;
const MANUAL_HEARTBEAT_MS = 30_000;
/** Job id whose manual email this worker instance is watching (lost if the worker restarts). */
let pollingJobId: string | null = null;

/** The email is filled and verified in Zoho: now it waits for the user, without a time limit. */
async function markReady(jobId: string) {
  const c = await getCampaign();
  if (c.activeJobId !== jobId) return;
  const r = c.recipients.find((x) => x.state === 'in_progress');
  c.awaitingUser = { email: r?.email ?? '', since: Date.now(), phase: 'ready', message: null };
  c.statusReason = `Waiting for you to send the email to ${r?.email} in Zoho.`;
  await saveCampaign(c);
  // The watchdog now only checks that the email is still being watched.
  await chrome.alarms.create(WATCHDOG_ALARM, { when: Date.now() + MANUAL_HEARTBEAT_MS });
}

/** Asks the Zoho frame every second whether the user sent the email (messages reach a hidden tab at once). */
async function pollManual(job: SendJob, frame: { tabId: number; frameId: number }): Promise<SendOutcome> {
  pollingJobId = job.jobId;
  try {
    for (;;) {
      const c = await getCampaign();
      if (c.activeJobId !== job.jobId) return { kind: 'aborted', message: 'Stopped waiting for the manual email.' };
      const msg: Message = { type: 'content:step', job, step: 'manualCheck' };
      let r: StepReply | undefined;
      try {
        r = (await withTimeout(chrome.tabs.sendMessage(frame.tabId, msg, { frameId: frame.frameId }), STEP_TIMEOUT_MS)) as StepReply | undefined;
      } catch (e) {
        return {
          kind: 'not_sent',
          message: `MailMate lost contact with the Zoho tab while the email was waiting${e instanceof Timeout ? ' (Chrome may have put it to sleep)' : ''}. Check Zoho, then choose what happened.`,
        };
      }
      if (r?.kind === 'done') {
        const o = r.outcome;
        // Anything other than a clear result means: the user decides.
        return o.kind === 'sent' || o.kind === 'not_sent' || o.kind === 'blocked' ? o : { kind: 'not_sent', message: o.message };
      }
      await sleep(MANUAL_POLL_MS);
    }
  } finally {
    if (pollingJobId === job.jobId) pollingJobId = null;
  }
}

async function setMethod(method: SendMethod): Promise<ControlResponse> {
  const c = await getCampaign();
  if (c.sending.method === method) return { ok: true };
  c.sending.method = method;
  await saveCampaign(c);
  const label = method === 'manual' ? 'Manual (you click Send in Zoho)' : 'Automatic';
  const when = c.activeJobId ? ' from the next recipient' : '';
  await logActivity({ at: Date.now(), email: null, subject: c.subject, outcome: 'info', message: `Send method changed to ${label}${when}.` });
  return { ok: true };
}

async function focusZoho(): Promise<ControlResponse> {
  const tabId = (await getMailFrame())?.tabId ?? (await findZohoTabId());
  if (tabId == null) return { ok: false, error: 'Zoho Mail tab not found.' };
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab?.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Could not open the Zoho tab: ${String(e)}` };
  }
}

async function manualAction(action: ManualAction): Promise<ControlResponse> {
  const c = await getCampaign();
  const now = Date.now();
  const res = applyManualAction(c, action, now);
  if (!res.ok) return res;
  await chrome.alarms.clear(WATCHDOG_ALARM);
  if (res.recordSend) await recordConfirmedSend(now);
  await saveCampaign(c);
  await logActivity({ at: now, email: res.email, subject: c.subject, outcome: res.log.outcome, message: res.log.message });
  if (c.status === 'running') {
    if (c.nextActionAt && c.nextActionAt > now) await scheduleTick(c.nextActionAt);
    else await tick();
  }
  return { ok: true };
}

async function handleResult(jobId: string, outcome: SendOutcome) {
  const c = await getCampaign();
  if (c.activeJobId !== jobId) return; // stale or already handled (e.g. watchdog)
  const r = c.recipients.find((x) => x.state === 'in_progress');
  const now = Date.now();
  c.activeJobId = null;
  c.activeJobStartedAt = null;
  c.awaitingUser = null;
  await chrome.alarms.clear(WATCHDOG_ALARM);

  const setRecipient = (state: RecipientState, note?: string) => {
    if (!r) return;
    r.state = state;
    r.note = note;
    r.updatedAt = now;
  };

  switch (outcome.kind) {
    case 'sent':
      setRecipient('sent');
      await recordConfirmedSend(now);
      c.nextActionAt = now + nextDelayMs(c.sending);
      c.statusReason = null;
      await saveCampaign(c);
      await logActivity({ at: now, email: r?.email ?? null, subject: c.subject, outcome: 'sent', message: outcome.message });
      if (c.status === 'running') await scheduleTick(c.nextActionAt);
      return;

    case 'not_sent':
      setRecipient('pending');
      c.awaitingUser = { email: r?.email ?? '', since: now, phase: 'not_sent', message: outcome.message };
      c.statusReason = null;
      await saveCampaign(c);
      await logActivity({ at: now, email: r?.email ?? null, subject: c.subject, outcome: 'info', message: outcome.message });
      return;

    case 'aborted':
      setRecipient('pending');
      await saveCampaign(c);
      await logActivity({ at: now, email: r?.email ?? null, subject: c.subject, outcome: 'info', message: outcome.message });
      return;

    case 'failed':
      if (outcome.recipientFault) setRecipient('failed', outcome.message);
      else setRecipient('pending');
      await saveCampaign(c);
      await logActivity({ at: now, email: r?.email ?? null, subject: c.subject, outcome: 'failed', message: outcome.message });
      if (c.status === 'running') await haltCampaign('paused', `Paused: ${outcome.message}`);
      return;

    case 'needs_review':
      setRecipient('needs_review', outcome.message);
      await saveCampaign(c);
      await logActivity({ at: now, email: r?.email ?? null, subject: c.subject, outcome: 'needs_review', message: outcome.message });
      if (c.status === 'running') await haltCampaign('paused', `Paused: could not confirm the send to ${r?.email}. ${outcome.message}`);
      return;

    case 'blocked':
      setRecipient(outcome.afterSend ? 'needs_review' : 'pending', outcome.afterSend ? outcome.message : undefined);
      await saveCampaign(c);
      await logActivity({ at: now, email: r?.email ?? null, subject: c.subject, outcome: 'blocked', message: outcome.message });
      if (c.status === 'running') await haltCampaign('blocked', `Stopped by a Zoho warning: ${outcome.message}`);
      return;
  }
}

async function watchdog() {
  const c = await getCampaign();
  if (!c.activeJobId || !c.activeJobStartedAt) return;
  if (c.awaitingUser?.phase === 'ready') {
    // No time limit while the user decides; just make sure the email is still being watched.
    await chrome.alarms.create(WATCHDOG_ALARM, { when: Date.now() + MANUAL_HEARTBEAT_MS });
    if (pollingJobId !== c.activeJobId) {
      const frame = await getMailFrame();
      const pending = c.recipients.find((x) => x.state === 'in_progress');
      if (!frame || !pending) {
        parkManual(c, 'MailMate lost track of the email waiting in Zoho. If you sent it, choose Mark as sent.');
        await saveCampaign(c);
        return;
      }
      const job: SendJob = { jobId: c.activeJobId, campaignId: c.id, email: pending.email, subject: c.subject, bodyHtml: '' };
      void pollManual(job, frame).then((outcome) => serial(() => handleResult(job.jobId, outcome)));
    }
    return;
  }
  const limit = jobTimeoutMs(c.attachments ?? []);
  if (Date.now() - c.activeJobStartedAt < limit - 1_000) {
    await chrome.alarms.create(WATCHDOG_ALARM, { when: c.activeJobStartedAt + limit });
    return;
  }
  await handleResult(c.activeJobId, {
    kind: 'needs_review',
    message: `No result from the Zoho tab within ${Math.round(limit / 60_000)} minutes (tab closed, reloaded or frozen?). Check the Sent folder.`,
  });
}

// ---------- Tab tracking ----------
// Session expiry: Zoho redirects signed-out users to accounts.zoho.com.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url) return;
  const s = await getZohoStatus();
  if (s?.tabId !== tabId) return;
  const host = new URL(info.url).hostname;
  if (host === 'accounts.zoho.com') {
    await setZohoStatus({
      ...s,
      connection: 'session_expired',
      account: null,
      composerOpen: false,
      detail: 'Zoho redirected to sign-in. Sign in to Zoho Mail again.',
      updatedAt: Date.now(),
    });
  } else if (host !== 'mail.zoho.com' && host !== 'workplace.zoho.com') {
    await setZohoStatus(null);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await getZohoStatus();
  if (s?.tabId === tabId) await setZohoStatus(null);
  const f = await getMailFrame();
  if (f?.tabId === tabId) await setMailFrame(null);
});

import type { InspectResponse, Message, PingReply } from '../types';
import { detect } from './zoho-detector';
import { inspectComposer } from './composer-inspector';
import { findNewMailButton, runStep } from './composer-controller';

// Content script. Runs in every Zoho frame: Zoho Workplace may host Mail in a
// sub-frame. Only the frame that actually shows the Mail UI handles send jobs.

const isTop = window === window.top;
const REPORT_INTERVAL_MS = 5_000;
let lastSerialized = '';
let lastSentAt = 0;

function hasMailUi(): boolean {
  return !!findNewMailButton();
}

function mailFrameHeartbeat() {
  if (!hasMailUi()) return;
  const msg: Message = { type: 'zoho:mailFrame' };
  chrome.runtime.sendMessage(msg).catch(() => {});
}
setInterval(mailFrameHeartbeat, REPORT_INTERVAL_MS);
setTimeout(mailFrameHeartbeat, 1_500);

function report(force = false) {
  // Only the top frame reports page status, so frames don't overwrite each other.
  if (!isTop) return;
  const status = detect();
  const serialized = JSON.stringify(status);
  const now = Date.now();
  if (!force && serialized === lastSerialized && now - lastSentAt < REPORT_INTERVAL_MS - 500) return;
  lastSerialized = serialized;
  lastSentAt = now;
  const msg: Message = { type: 'zoho:status', status };
  chrome.runtime.sendMessage(msg).catch(() => {
    /* extension reloaded or worker waking up; next heartbeat retries */
  });
}

if (isTop) {
  let debounce: number | undefined;
  new MutationObserver(() => {
    clearTimeout(debounce);
    debounce = window.setTimeout(() => report(), 400);
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => report(), REPORT_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => report(true));
  window.addEventListener('hashchange', () => report(true));
  report(true);
}

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse: (r: unknown) => void) => {
  if (msg.type === 'content:inspectComposer') {
    if (hasMailUi() || (isTop && document.querySelector('iframe') === null)) {
      sendResponse({ ok: true, report: inspectComposer() } satisfies InspectResponse);
      return false;
    }
    if (isTop) {
      // Give a Mail sub-frame the chance to answer first.
      setTimeout(() => sendResponse({ ok: true, report: inspectComposer() } satisfies InspectResponse), 700);
      return true;
    }
    return false;
  }

  // Direct check from the worker. Messages reach a hidden tab at once, unlike its slowed-down timers.
  if (msg.type === 'content:ping') {
    sendResponse({ top: isTop, hasMailUi: hasMailUi(), status: isTop ? detect() : null } satisfies PingReply);
    return false;
  }

  // The service worker addresses send steps to one specific frame (frameId), never to all frames.
  if (msg.type === 'content:step') {
    if (msg.step === 'open' && !hasMailUi()) {
      sendResponse({ kind: 'done', outcome: { kind: 'failed', message: 'Zoho "New Mail" button not found. Open the Mail view.' } });
      return false;
    }
    void runStep(msg.job, msg.step, msg.attempt).then(sendResponse);
    return true;
  }
  return false;
});

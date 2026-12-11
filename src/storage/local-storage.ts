import { clearAttachments } from './attachments';
import { DEFAULT_SENDING, type ActivityEntry, type Campaign, type MailFrame, type ZohoStatus } from '../types';

// chrome.storage.local: durable campaign data, send history, activity log.
// chrome.storage.session: volatile runtime status (cleared on browser restart).

export const KEYS = {
  campaign: 'campaign',
  sendHistory: 'sendHistory',
  activity: 'activity',
  zohoStatus: 'zohoStatus',
  mailFrame: 'mailFrame',
  lastRun: 'lastRun',
} as const;

const ACTIVITY_LIMIT = 500;
const HISTORY_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export function newCampaign(): Campaign {
  return {
    id: crypto.randomUUID(),
    name: '',
    subject: '',
    body: '',
    bodyHtml: '',
    recipients: [],
    invalidEntries: [],
    duplicatesRemoved: 0,
    sending: { ...DEFAULT_SENDING },
    status: 'draft',
    statusReason: null,
    nextActionAt: null,
    activeJobId: null,
    activeJobStartedAt: null,
    awaitingUser: null,
    attachments: [],
    nameFormat: 'first',
    nameFallback: 'there',
    createdAt: Date.now(),
  };
}

export async function getCampaign(): Promise<Campaign> {
  const r = await chrome.storage.local.get(KEYS.campaign);
  const c = r[KEYS.campaign] as Campaign | undefined;
  return c ? { ...newCampaign(), ...c, sending: { ...DEFAULT_SENDING, ...c.sending } } : newCampaign();
}

export async function saveCampaign(c: Campaign): Promise<void> {
  await chrome.storage.local.set({ [KEYS.campaign]: c });
}

/** Read-modify-write helper. */
export async function updateCampaign(fn: (c: Campaign) => Campaign | void): Promise<Campaign> {
  const c = await getCampaign();
  const next = fn(c) ?? c;
  await saveCampaign(next);
  return next;
}

/** Timestamps of confirmed sends (across campaigns), used for the rolling daily cap. */
export async function getSendHistory(): Promise<number[]> {
  const r = await chrome.storage.local.get(KEYS.sendHistory);
  return (r[KEYS.sendHistory] as number[] | undefined) ?? [];
}

export async function recordConfirmedSend(at: number): Promise<void> {
  const h = (await getSendHistory()).filter((t) => at - t < HISTORY_KEEP_MS);
  h.push(at);
  await chrome.storage.local.set({ [KEYS.sendHistory]: h });
}

export async function getActivity(): Promise<ActivityEntry[]> {
  const r = await chrome.storage.local.get(KEYS.activity);
  return (r[KEYS.activity] as ActivityEntry[] | undefined) ?? [];
}

export async function logActivity(entry: ActivityEntry): Promise<void> {
  const a = await getActivity();
  a.push(entry);
  await chrome.storage.local.set({ [KEYS.activity]: a.slice(-ACTIVITY_LIMIT) });
}

export async function getZohoStatus(): Promise<ZohoStatus | null> {
  const r = await chrome.storage.session.get(KEYS.zohoStatus);
  return (r[KEYS.zohoStatus] as ZohoStatus | undefined) ?? null;
}

export async function setZohoStatus(status: ZohoStatus | null): Promise<void> {
  if (status === null) await chrome.storage.session.remove(KEYS.zohoStatus);
  else await chrome.storage.session.set({ [KEYS.zohoStatus]: status });
}

export async function getMailFrame(): Promise<MailFrame | null> {
  const r = await chrome.storage.session.get(KEYS.mailFrame);
  return (r[KEYS.mailFrame] as MailFrame | undefined) ?? null;
}

export async function setMailFrame(f: MailFrame | null): Promise<void> {
  if (f === null) await chrome.storage.session.remove(KEYS.mailFrame);
  else await chrome.storage.session.set({ [KEYS.mailFrame]: f });
}

/** Subscribe to changes of a key. Returns an unsubscribe function. */
export function watchKey<T>(
  area: 'local' | 'session',
  key: keyof typeof KEYS,
  cb: (value: T | undefined) => void,
): () => void {
  const storageKey = KEYS[key];
  const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName === area && storageKey in changes) cb(changes[storageKey].newValue as T | undefined);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** "Clear campaign data" (spec §12). Keeps send history so the daily cap still holds. */
export async function clearCampaignData(): Promise<void> {
  await chrome.storage.local.remove([KEYS.campaign, KEYS.activity]);
  await clearAttachments().catch(() => undefined);
}

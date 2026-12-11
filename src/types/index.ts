// Shared types across side panel, service worker and content script.

import type { NameFormat } from '../campaign/personalize';

export type ConnectionStatus = 'connected' | 'not_detected' | 'session_expired' | 'attention_required';

export type CampaignStatus = 'draft' | 'running' | 'paused' | 'stopped' | 'completed' | 'blocked';

export type RecipientState =
  | 'pending'
  | 'in_progress'
  | 'sent'
  | 'failed'
  | 'needs_review'
  | 'skipped';

export interface ZohoStatus {
  connection: ConnectionStatus;
  /** Account address, only when safely readable from the visible page. */
  account: string | null;
  composerOpen: boolean;
  detail: string | null;
  tabId: number | null;
  url: string | null;
  updatedAt: number;
}

/** The tab + frame where Zoho's Mail UI was last seen. Send jobs go only there. */
export interface MailFrame {
  tabId: number;
  frameId: number;
  updatedAt: number;
}

export interface Recipient {
  email: string;
  /** Name as imported or typed (full name when known). */
  name?: string;
  /** Name was guessed from the address and not yet accepted: not used in emails until then. */
  nameGuessed?: boolean;
  state: RecipientState;
  /** Provider or controller message for failed / needs-review recipients. */
  note?: string;
  updatedAt?: number;
}

export type CapPreset = 50 | 80 | 100 | 'custom';

/** auto: MailMate clicks Send. manual: MailMate fills the email, the user clicks Send in Zoho. */
export type SendMethod = 'auto' | 'manual';

export interface SendingSettings {
  method: SendMethod;
  capPreset: CapPreset;
  capCustom: number | null;
  intervalSeconds: number;
  /** Each wait is picked at random between half and 1.5x the interval. */
  intervalRandom: boolean;
  windowEnabled: boolean;
  /** "HH:MM" 24h, local time zone. */
  windowStart: string;
  windowEnd: string;
}

export const DEFAULT_SENDING: SendingSettings = {
  method: 'auto',
  capPreset: 50,
  capCustom: null,
  intervalSeconds: 120,
  intervalRandom: false,
  windowEnabled: false,
  windowStart: '09:00',
  windowEnd: '17:00',
};

export interface Campaign {
  id: string;
  name: string;
  subject: string;
  /** Plain-text version of the body (validation, review). */
  body: string;
  /** Formatted body from the editor (sanitized HTML). Empty in older campaigns: use body. */
  bodyHtml: string;
  recipients: Recipient[];
  /** Rejected entries from the last imports, kept so the user can copy and fix them. */
  invalidEntries: string[];
  duplicatesRemoved: number;
  sending: SendingSettings;
  status: CampaignStatus;
  /** Why the campaign is paused/blocked/stopped, shown in the panel. */
  statusReason: string | null;
  /** Epoch ms of the next planned send, when known. */
  nextActionAt: number | null;
  /** Id of the job currently being sent, if any. */
  activeJobId: string | null;
  activeJobStartedAt: number | null;
  /** Manual method: an email is filled in Zoho and waits for the user. */
  awaitingUser: AwaitingUser | null;
  /** Files attached to every email. The bytes live in IndexedDB (storage/attachments.ts). */
  attachments: AttachmentMeta[];
  /** What {Name} becomes: the first name or the whole name. */
  nameFormat: NameFormat;
  /** Put in place of {Name} when a recipient has no name. Empty: the placeholder is dropped. */
  nameFallback: string;
  createdAt: number;
}

export interface AttachmentMeta {
  id: string;
  name: string;
  size: number;
  type: string;
}

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** Time allowed for Zoho to upload the files of one email: 60s plus 10s per MB, at most 3 minutes. */
export function attachBudgetMs(files: AttachmentMeta[]): number {
  if (!files.length) return 0;
  const mb = files.reduce((n, f) => n + f.size, 0) / (1024 * 1024);
  return Math.min(180_000, 60_000 + Math.ceil(mb) * 10_000);
}

/** Watchdog limit for one job: the base limit plus the attachment upload budget. */
export function jobTimeoutMs(files: AttachmentMeta[]): number {
  return JOB_TIMEOUT_MS + attachBudgetMs(files);
}

export interface AwaitingUser {
  email: string;
  since: number;
  /** ready: filled, waiting for the user to click Send. not_sent: closed without a "sent" confirmation. */
  phase: 'ready' | 'not_sent';
  message: string | null;
}

export type ActivityOutcome = 'sent' | 'failed' | 'needs_review' | 'blocked' | 'info';

export interface ActivityEntry {
  at: number;
  email: string | null;
  subject: string | null;
  outcome: ActivityOutcome;
  message: string | null;
}

/** Minimum interval: chrome.alarms cannot reliably fire faster than 30s. */
export const MIN_INTERVAL_SECONDS = 30;
export const MAX_INTERVAL_SECONDS = 7200;
/** Interval presets, in minutes. */
export const INTERVAL_OPTIONS = [0.5, 1, 1.5, 2, 3, 5, 10, 15, 30, 60, 120];

/**
 * Status older than this is treated as "not detected". Generous because Chrome
 * runs a hidden tab's heartbeat only about once a minute after 5 minutes; the
 * worker also checks the tab directly (ping) before every send.
 */
export const STATUS_STALE_MS = 90_000;

/** Max time for one compose-and-send operation before it is marked Needs review. */
export const JOB_TIMEOUT_MS = 120_000;

// ---- Composer automation ----

export interface SendJob {
  jobId: string;
  campaignId: string;
  email: string;
  subject: string;
  /** Sanitized HTML to put in Zoho's body editor. */
  bodyHtml: string;
  /** Files to attach (same for every recipient). Missing in jobs from older versions. */
  attachments?: AttachmentMeta[];
}

export type SendOutcome =
  /** Zoho visibly confirmed the message was sent. */
  | { kind: 'sent'; message: string | null }
  /**
   * Nothing was submitted. recipientFault=true when Zoho rejected this address
   * (recipient marked Failed); otherwise the recipient goes back to Pending.
   */
  | { kind: 'failed'; message: string; recipientFault?: boolean }
  /** Send was clicked but the outcome could not be confirmed. Never retried automatically. */
  | { kind: 'needs_review'; message: string }
  /** Provider warning, limit, or security challenge. Campaign must stop. */
  | { kind: 'blocked'; message: string; afterSend: boolean }
  /** Campaign was paused/stopped before Send was clicked. Recipient goes back to pending. */
  | { kind: 'aborted'; message: string }
  /** Manual method: the email was closed (or lost) without a "sent" confirmation. The user decides. */
  | { kind: 'not_sent'; message: string };

// ---- Composer inspection (diagnostics) ----

export interface InspectedElement {
  role: 'to' | 'subject' | 'body' | 'send' | 'from' | 'unknown';
  tag: string;
  type: string | null;
  id: string | null;
  name: string | null;
  ariaLabel: string | null;
  ariaRole: string | null;
  placeholder: string | null;
  title: string | null;
  contentEditable: boolean;
  inIframe: boolean;
  dataAttributes: Record<string, string>;
  classList: string[];
  visible: boolean;
  valueLength: number;
  buttonText: string | null;
  cssPath: string;
}

export interface ComposerInspection {
  url: string;
  pathHash: string;
  title: string;
  timestamp: string;
  iframes: { src: string | null; id: string | null; sameOrigin: boolean; hasEditableBody: boolean }[];
  candidates: InspectedElement[];
  /** For each element that looks like Send: the element and up to 5 ancestors. */
  sendChains: SendChainNode[][];
  notes: string[];
}

export interface SendChainNode {
  tag: string;
  id: string | null;
  role: string | null;
  tabindex: string | null;
  title: string | null;
  ariaLabel: string | null;
  ownText: string;
  classList: string[];
  dataAttributes: Record<string, string>;
  hasOnclick: boolean;
  disabled: boolean;
  chosenTarget: boolean;
}

// ---- Messages ----

export type Message =
  | { type: 'zoho:status'; status: Omit<ZohoStatus, 'tabId' | 'url' | 'updatedAt'> }
  /** Heartbeat from the frame that shows Zoho's Mail UI (the only frame that may send). */
  | { type: 'zoho:mailFrame' }
  | { type: 'panel:inspectComposer' }
  | { type: 'content:inspectComposer' }
  | { type: 'panel:start' }
  | { type: 'panel:pause' }
  | { type: 'panel:resume' }
  | { type: 'panel:stop' }
  /** Panel asks the worker to check the Zoho tab directly (heartbeats slow down in hidden tabs). */
  | { type: 'panel:probe' }
  /** Change the send method of the stored campaign (applies from the next recipient). */
  | { type: 'panel:setMethod'; method: SendMethod }
  /** Bring the Zoho tab and its window to the front. */
  | { type: 'panel:focusZoho' }
  /** User's answer for a manual email: fill it again, it was sent, or skip the recipient. */
  | { type: 'panel:manual'; action: 'retry' | 'markSent' | 'skip' }
  /** Worker asks a Zoho frame whether it is alive and what it shows. */
  | { type: 'content:ping' }
  /** Zoho frame asks the worker for one chunk of an attachment (base64). */
  | { type: 'content:attachmentChunk'; id: string; index: number }
  /** One short step of a send job; the worker does all the waiting between steps. */
  | { type: 'content:step'; job: SendJob; step: SendStep; attempt?: number };

export type SendStep = 'open' | 'locate' | 'fillTo' | 'commit' | 'fill' | 'attach' | 'verify' | 'send' | 'sendCheck' | 'arm' | 'manualCheck';

/** Reply to one step: go on, ask again later, or a final outcome for the job. */
export type StepReply = { kind: 'next' } | { kind: 'wait' } | { kind: 'done'; outcome: SendOutcome };

export interface PingReply {
  top: boolean;
  hasMailUi: boolean;
  status: Omit<ZohoStatus, 'tabId' | 'url' | 'updatedAt'> | null;
}

export type InspectResponse =
  | { ok: true; report: ComposerInspection }
  | { ok: false; error: string };

export type ChunkReply = { ok: true; data: string; last: boolean } | { ok: false; error: string };

export type ControlResponse = { ok: true } | { ok: false; error: string };

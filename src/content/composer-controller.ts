import { attachBudgetMs, type AttachmentMeta, type ChunkReply, type Message, type SendJob, type SendOutcome, type SendStep, type StepReply } from '../types';
import { KEYS } from '../storage/local-storage';
import { sanitizeHtml, textFingerprint } from '../campaign/rich-text';
import type { Campaign } from '../types';

// Drives Zoho's own New Mail composer: open it, fill one recipient, subject and
// body, verify every field, click Zoho's Send button, and confirm the result.
// No hidden automation tricks: plain DOM events on Zoho's visible controls.
//
// Selectors use labels/text/roles, not Zoho's generated CSS classes. When a
// control cannot be identified with confidence, the job fails before sending.

const BLOCK_RE =
  /(limit|exceed|quota|blocked|suspend|restrict|unusual activity|captcha|verif(y|ication)|spam|too many|try again later|policy violation)/i;
const SENT_RE = /\b(mail|message|email)?\s*(has been |was |successfully )?sent\b/i;
/** Stricter: a real confirmation sentence, not just a "Sent" folder label (manual method, where the user may browse Zoho). */
const SENT_PHRASE_RE = /\b(mail|message|email)\s+(has been |was |successfully )?sent\b|\bsent successfully\b|\b(has been|was) sent\b/i;
const NOT_SENT_RE = /(not sent|unsent|could not|couldn't|failed|unable)/i;

function isVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el as HTMLElement).isConnected) return false;
  const r = (el as HTMLElement).getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const s = getComputedStyle(el as HTMLElement);
  return s.visibility !== 'hidden' && s.display !== 'none';
}

function labelText(el: Element): string {
  return (
    el.getAttribute('aria-label') ||
    el.getAttribute('title') ||
    el.getAttribute('data-tooltip') ||
    (el.textContent ?? '')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function realClick(el: HTMLElement) {
  el.scrollIntoView({ block: 'nearest' });
  const r = el.getBoundingClientRect();
  const base = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: r.left + r.width / 2,
    clientY: r.top + r.height / 2,
    button: 0,
  };
  const ptr = { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true };
  el.dispatchEvent(new PointerEvent('pointerover', ptr));
  el.dispatchEvent(new MouseEvent('mouseover', base));
  el.dispatchEvent(new PointerEvent('pointerdown', { ...ptr, buttons: 1 }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
  el.focus?.();
  el.dispatchEvent(new PointerEvent('pointerup', ptr));
  el.dispatchEvent(new MouseEvent('mouseup', base));
  el.dispatchEvent(new MouseEvent('click', base));
}

/** Text that belongs to the element itself (not its children). */
function ownText(el: Element): string {
  return Array.from(el.childNodes)
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SEND_LABEL_RE = /^send(\s|\(|$)/i;
const NOT_SEND_RE = /(later|schedul|option|draft|share|receipt|copy|myself)/i;
const CLICKABLE = 'button, [role="button"], a[href], [tabindex], [onclick], [data-action]';

/**
 * Zoho's Send control: an element whose own text is exactly "Send", or whose
 * label/title starts with "Send" (e.g. "Send (Ctrl+Enter)"), excluding Send Later etc.
 * Returns the clickable element around it plus the text element itself.
 */
export function findSendButton(root: ParentNode): { target: HTMLElement; leaf: HTMLElement } | null {
  // Zoho Mail's composer Send button (confirmed via diagnostics, Dec 2026).
  const zoho = root.querySelector<HTMLElement>('button[data-testid="com_send"]');
  if (zoho && isVisible(zoho)) return { target: zoho, leaf: zoho };
  const all = Array.from(root.querySelectorAll<HTMLElement>('*')).filter(isVisible);
  const matches = all.filter((el) => {
    if (el.closest('[role="menu"], [role="listbox"]')) return false;
    const own = ownText(el);
    if (/^send$/i.test(own)) return true;
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    return SEND_LABEL_RE.test(label) && !NOT_SEND_RE.test(label) && !NOT_SEND_RE.test(el.textContent ?? '');
  });
  for (const leaf of matches) {
    const target = (leaf.closest(CLICKABLE) as HTMLElement | null) ?? leaf;
    if (NOT_SEND_RE.test((target.textContent ?? '').trim())) continue;
    return { target, leaf };
  }
  return null;
}

/** Find the deepest visible clickable element whose label matches exactly. */
function findButton(root: ParentNode, re: RegExp): HTMLElement | null {
  const preferred = Array.from(root.querySelectorAll<HTMLElement>('button, [role="button"], a'))
    .filter(isVisible)
    .filter((el) => re.test(labelText(el)));
  if (preferred.length) return preferred[0];
  // Fallback: leaf-ish elements with matching text (Zoho sometimes uses div/span buttons).
  const leaves = Array.from(root.querySelectorAll<HTMLElement>('div, span'))
    .filter(isVisible)
    .filter((el) => re.test(labelText(el)) && !Array.from(el.children).some((c) => re.test(labelText(c))));
  return leaves[0] ?? null;
}

export function findNewMailButton(root: ParentNode = document): HTMLElement | null {
  return findButton(root, /^new mail$/i);
}

const SUBJECT_SELECTOR = [
  'input[placeholder*="subject" i]',
  'input[aria-label*="subject" i]',
  'input[name*="subject" i]',
  'input[id*="subject" i]',
].join(',');

function visibleSubjects(): HTMLInputElement[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>(SUBJECT_SELECTOR)).filter(isVisible);
}

/** Climb from the subject field to the smallest ancestor that also holds the Send button. */
function composerRootFrom(subject: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = subject.parentElement;
  for (let i = 0; el && i < 20; i++, el = el.parentElement) {
    if (findSendButton(el)) return el;
  }
  return null;
}

interface Composer {
  root: HTMLElement;
  subject: HTMLInputElement;
  body: HTMLElement;
  bodyDoc: Document;
  send: HTMLElement;
  sendLeaf: HTMLElement;
}

const TEXT_FIELDS = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), [contenteditable="true"]';

function fieldLabel(el: Element): string {
  return [el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('name'), el.id].filter(Boolean).join(' ');
}

function findToField(root: HTMLElement, subject: HTMLElement): HTMLElement | null {
  const before = (el: Element) => !!(el.compareDocumentPosition(subject) & Node.DOCUMENT_POSITION_FOLLOWING);
  const inputs = Array.from(root.querySelectorAll<HTMLElement>(TEXT_FIELDS)).filter(
    (el) => isVisible(el) && el !== subject && !subject.contains(el) && before(el),
  );

  const byLabel = inputs.find((el) => /(^|\b)(to|recipients?)(\b|$)/i.test(fieldLabel(el)));
  if (byLabel) return byLabel;

  // Zoho focuses the To field when New Mail opens.
  const active = root.ownerDocument.activeElement as HTMLElement | null;
  if (active && inputs.includes(active) && !/(from|cc|bcc|search)/i.test(fieldLabel(active))) return active;

  // Otherwise: the first text field before the subject that is not From/Cc/Bcc/Search.
  return inputs.find((el) => !/(from|cc|bcc|search|font)/i.test(fieldLabel(el))) ?? null;
}

/** The "To" label in the composer (Zoho shows "To ⌄" before the field is active). */
function findToLabel(root: HTMLElement, subject: HTMLElement): HTMLElement | null {
  return (
    Array.from(root.querySelectorAll<HTMLElement>('*')).find(
      (el) =>
        isVisible(el) &&
        /^to$/i.test(ownText(el)) &&
        !!(el.compareDocumentPosition(subject) & Node.DOCUMENT_POSITION_FOLLOWING),
    ) ?? null
  );
}

/** The container of the To field that does not include the subject (holds recipient chips). */
function toAreaOf(to: HTMLElement, subject: HTMLElement): HTMLElement {
  let area: HTMLElement = to;
  for (let el = to.parentElement; el && !el.contains(subject); el = el.parentElement) area = el;
  return area;
}

function findBody(root: HTMLElement, exclude: HTMLElement[]): { body: HTMLElement; doc: Document } | null {
  for (const f of Array.from(root.querySelectorAll('iframe'))) {
    try {
      const doc = f.contentDocument;
      if (doc?.body && isVisible(f) && (doc.body.isContentEditable || doc.designMode === 'on')) return { body: doc.body, doc };
    } catch {
      /* cross-origin */
    }
  }
  const editable = Array.from(root.querySelectorAll<HTMLElement>('[contenteditable="true"]')).find(
    (el) => isVisible(el) && !exclude.some((x) => x.contains(el) || el.contains(x)),
  );
  return editable ? { body: editable, doc: document } : null;
}

function locate(subject: HTMLInputElement): Composer | string {
  const root = composerRootFrom(subject);
  if (!root) return 'Could not find the Send button next to the Subject field.';
  const sendBtn = findSendButton(root);
  if (!sendBtn) return 'Send button not found.';
  const body = findBody(root, [subject]);
  if (!body) return 'Message body editor not found.';
  return { root, subject, body: body.body, bodyDoc: body.doc, send: sendBtn.target, sendLeaf: sendBtn.leaf };
}

function setInputValue(el: HTMLInputElement, value: string) {
  el.focus();
  el.select();
  // execCommand goes through the browser's normal editing path, so frameworks see real input events.
  if (!document.execCommand('insertText', false, value) || el.value !== value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function setBody(body: HTMLElement, doc: Document, html: string) {
  body.focus();
  doc.execCommand('selectAll', false);
  if (!doc.execCommand('insertHTML', false, html)) {
    body.innerHTML = html;
    body.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

const normalize = (s: string) => s.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();


/** Visible provider warning / security challenge anywhere on the page. */
export function findBlockingCondition(): string | null {
  const captcha = document.querySelector('iframe[src*="captcha" i], iframe[src*="recaptcha" i], [id*="captcha" i]');
  if (isVisible(captcha)) return 'A CAPTCHA or security check is showing in Zoho Mail.';
  for (const d of Array.from(document.querySelectorAll('[role="alertdialog"], [role="dialog"], [role="alert"]'))) {
    if (!isVisible(d)) continue;
    const t = normalize((d as HTMLElement).innerText).slice(0, 300);
    if (BLOCK_RE.test(t)) return t;
  }
  return null;
}

function visibleDialogs(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="alertdialog"], [role="dialog"]')).filter(isVisible);
}

async function campaignStillWantsJob(job: SendJob): Promise<boolean> {
  const r = await chrome.storage.local.get(KEYS.campaign);
  const c = r[KEYS.campaign] as Campaign | undefined;
  return !!c && c.id === job.campaignId && c.status === 'running' && c.activeJobId === job.jobId;
}

// ---------- Run log (local only, for diagnostics) ----------

let runLog: string[] = [];
let runEmail = '';

function redact(text: string): string {
  return text
    .split(runEmail)
    .join('<recipient>')
    .replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[A-Za-z]{2,}/g, '<email>');
}

function step(msg: string) {
  runLog.push(`${new Date().toISOString().slice(11, 23)} ${redact(msg)}`);
}

function describeEl(el: Element | null): string {
  if (!el) return 'null';
  const attrs = ['id', 'role', 'aria-label', 'placeholder', 'data-testid', 'contenteditable', 'type']
    .map((a) => (el.getAttribute(a) != null ? `${a}="${el.getAttribute(a)}"` : ''))
    .filter(Boolean)
    .join(' ');
  return `<${el.tagName.toLowerCase()} ${attrs} class="${Array.from(el.classList).slice(0, 4).join(' ')}">`;
}

/** Tag/class/role outline of an element (text shown redacted), for diagnostics. */
function outline(el: Element, depth = 0, maxDepth = 5): string {
  if (depth > maxDepth) return '';
  const own = ownText(el);
  const line = `${'  '.repeat(depth)}${describeEl(el)}${own ? ` text(${redact(own).slice(0, 40)})` : ''}${
    el instanceof HTMLInputElement ? ` value(${redact(el.value)})` : ''
  }`;
  return [line, ...Array.from(el.children).slice(0, 12).map((c) => outline(c, depth + 1, maxDepth))].filter(Boolean).join('\n');
}

async function saveRunLog(outcome: SendOutcome) {
  step(`OUTCOME ${outcome.kind}: ${outcome.message ?? ''}`);
  await chrome.storage.local.set({ [KEYS.lastRun]: { at: Date.now(), outcome: outcome.kind, log: runLog } });
}


// ---------- Keyboard helpers ----------

function keyEvent(el: HTMLElement, type: 'keydown' | 'keypress' | 'keyup', k: string, code: string, keyCode: number, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
  const ev = new KeyboardEvent(type, { key: k, code, bubbles: true, cancelable: true, composed: true, ...mods });
  Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
  Object.defineProperty(ev, 'which', { get: () => keyCode });
  if (type === 'keypress') Object.defineProperty(ev, 'charCode', { get: () => keyCode });
  return el.dispatchEvent(ev);
}

function key(el: HTMLElement, k: string, code: string, keyCode: number, mods: { ctrlKey?: boolean } = {}) {
  keyEvent(el, 'keydown', k, code, keyCode, mods);
  if (!mods.ctrlKey) keyEvent(el, 'keypress', k, code, keyCode, mods);
  keyEvent(el, 'keyup', k, code, keyCode, mods);
}

function keyCodeFor(ch: string): { code: string; keyCode: number; shift: boolean } {
  if (/[a-z]/i.test(ch)) return { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), shift: ch !== ch.toLowerCase() };
  if (/[0-9]/.test(ch)) return { code: `Digit${ch}`, keyCode: ch.charCodeAt(0), shift: false };
  const map: Record<string, [string, number, boolean]> = {
    '@': ['Digit2', 50, true],
    '.': ['Period', 190, false],
    '-': ['Minus', 189, false],
    _: ['Minus', 189, true],
    '+': ['Equal', 187, true],
    ',': ['Comma', 188, false],
    ';': ['Semicolon', 186, false],
  };
  const m = map[ch];
  return m ? { code: m[0], keyCode: m[1], shift: m[2] } : { code: '', keyCode: 0, shift: false };
}

/**
 * Enters text in one go, with each character's key events so Zoho's recipient
 * box sees them, and no pauses. Pauses would rely on page timers, which Chrome
 * slows down to about one per minute in a tab that has been hidden for a while.
 */
function typeKeys(el: HTMLElement, text: string) {
  el.focus();
  for (const ch of text) {
    const { code, keyCode, shift } = keyCodeFor(ch);
    const proceed = keyEvent(el, 'keydown', ch, code, keyCode, { shiftKey: shift });
    keyEvent(el, 'keypress', ch, code, ch.charCodeAt(0), { shiftKey: shift });
    if (proceed) el.ownerDocument.execCommand('insertText', false, ch);
    keyEvent(el, 'keyup', ch, code, keyCode, { shiftKey: shift });
  }
}

/** Fire blur/focusout directly: real focus changes don't fire them while the side panel has focus. */
function forceBlur(el: HTMLElement) {
  el.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }));
  el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
  el.blur();
}

// ---------- Recipient ----------

/** The To row's current text input. */
function currentToInput(toArea: HTMLElement): HTMLElement | null {
  const zoho = toArea.querySelector<HTMLElement>('input[data-testid="com_To_field"]');
  if (zoho) return zoho;
  return Array.from(toArea.querySelectorAll<HTMLElement>(TEXT_FIELDS)).find(isVisible) ?? (toArea.matches(TEXT_FIELDS) ? toArea : null);
}

function typedText(el: HTMLElement | null): string {
  if (!el) return '';
  return (el instanceof HTMLInputElement ? el.value : el.innerText).trim();
}

const EMAIL_IN_TEXT = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[A-Za-z]{2,}/g;

/** The To row only (Zoho's #addressBar also holds Cc/Bcc rows). */
function toRowOf(toArea: HTMLElement): HTMLElement {
  const input = currentToInput(toArea);
  return (input?.closest('.zmCRow') as HTMLElement | null) ?? toArea;
}

/**
 * 'yes'   = the address is a committed recipient (chip) and nothing is left typed.
 * 'wrong' = some other address is in the To row.
 * 'no'    = not committed yet.
 */
function recipientCommitted(toArea: HTMLElement, email: string): 'yes' | 'no' | 'wrong' {
  const row = toRowOf(toArea);
  const input = currentToInput(toArea);
  const typed = typedText(input).toLowerCase();
  const found = new Set<string>();
  const add = (s: string | null | undefined) => (s?.match(EMAIL_IN_TEXT) ?? []).forEach((m) => found.add(m.toLowerCase()));
  row.querySelectorAll('*').forEach((el) => {
    if (el === input) return;
    add(ownText(el));
    add(el.getAttribute('title'));
    add(el.getAttribute('data-email'));
    add(el.getAttribute('aria-label'));
    add(el.getAttribute('data-tooltip'));
  });
  if (Array.from(found).some((a) => a !== email)) return 'wrong';
  if (typed) return 'no';
  if (found.has(email)) return 'yes';
  // Chip may show only a name; accept the local part shown in the row, with the input now empty.
  const local = email.split('@')[0];
  const rowText = normalize(row.innerText).toLowerCase();
  return rowText.includes(local) ? 'yes' : 'no';
}

/** Visible autocomplete options anywhere in this document. */
function visibleOptions(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).filter(isVisible);
}

// ---------- Attachments ----------
//
// MailMate hands the files to Zoho's own attach control (its file field, or a
// drop on the composer), then waits until Zoho shows every file name with no
// upload in progress. The bytes come from the extension in chunks.

interface AttachState {
  files: File[];
  startedAt: number;
  budgetMs: number;
  /** Index into ATTACH_METHODS of the method tried last; -1 before the first. */
  method: number;
  methodAt: number;
  /** Method 1 clicks Zoho's attach button first, then looks for its file field on the next call. */
  clickedAttach?: boolean;
  /** The current method gave Zoho the files; never give them twice with the same method. */
  handedOver?: boolean;
  /** When MailMate clicked the Attach button of Zoho's Attach window. */
  dialogAttachAt?: number;
  /** When MailMate first saw Zoho's Attach window after handing it the files. */
  handedOverAt?: number;
  inputsBefore?: Set<HTMLInputElement>;
  readySince?: number;
  error?: string;
}

const ATTACH_ERROR_RE =
  /((attach|upload|file)[^.]{0,60}(fail|exceed|too large|too big|not allowed|not supported|blocked|limit|virus|malware))|((fail|unable|could ?n[o']t|error)[^.]{0,40}(attach|upload))/i;
const UPLOADING_RE = /\buploading\b|\b\d{1,3}\s?%/i;
/** Wait this long after a method shows no effect before trying the next one. */
const ATTACH_METHOD_WAIT_MS = 6_000;
/** Click the Attach window's Attach button after this long even if MailMate cannot read its file list. */
const ATTACH_DIALOG_FALLBACK_MS = 15_000;

async function loadAttachment(meta: AttachmentMeta): Promise<File> {
  const parts: Uint8Array[] = [];
  for (let index = 0; ; index++) {
    const msg: Message = { type: 'content:attachmentChunk', id: meta.id, index };
    const r = (await chrome.runtime.sendMessage(msg)) as ChunkReply | undefined;
    if (!r?.ok) throw new Error(r?.error ?? 'no reply from MailMate');
    const bin = atob(r.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    parts.push(bytes);
    if (r.last) break;
  }
  const file = new File(parts, meta.name, { type: meta.type });
  if (file.size !== meta.size) throw new Error(`${meta.name} arrived incomplete (${file.size} of ${meta.size} bytes)`);
  return file;
}

function fileList(files: File[]): FileList {
  const dt = new DataTransfer();
  files.forEach((f) => dt.items.add(f));
  return dt.files;
}

function giveFilesToInput(input: HTMLInputElement, files: File[]) {
  input.files = fileList(files);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function dropFiles(target: HTMLElement, files: File[]) {
  const r = target.getBoundingClientRect();
  const at = { clientX: r.left + r.width / 2, clientY: r.top + Math.min(40, r.height / 2) };
  for (const type of ['dragenter', 'dragover', 'drop'] as const) {
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt, ...at }));
  }
}

/** Elements of the composer outside the message body (the body may mention a file name). */
function outsideBody(c: Composer): HTMLElement[] {
  return Array.from(c.root.querySelectorAll<HTMLElement>('*')).filter((el) => el !== c.body && !c.body.contains(el) && !el.contains(c.body));
}

const shortName = (name: string) => name.toLowerCase().replace(/\.[^.]+$/, '').slice(0, 16);

/** Elements among `els` that show this file's name (chip text, title or label; Zoho may shorten long names). */
function namedIn(els: HTMLElement[], name: string): HTMLElement[] {
  const full = name.toLowerCase();
  const short = shortName(name);
  return els.filter((el) => {
    const own = ownText(el).toLowerCase();
    const attr = `${el.getAttribute('title') ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('data-name') ?? ''}`.toLowerCase();
    if (own.includes(full) || attr.includes(full)) return true;
    return short.length >= 6 && full.length > 20 && (own.startsWith(short) || attr.includes(short));
  });
}

/** The row around a name element: a few levels up, never up to `top` or the Subject's container. */
function rowOf(el: HTMLElement, top: HTMLElement, subject: HTMLElement): HTMLElement {
  let row = el;
  for (let i = 0, p = el.parentElement; i < 3 && p && p !== top && !p.contains(subject); i++, p = p.parentElement) row = p;
  return row;
}

interface AttachStatus {
  shown: string[];
  missing: string[];
  uploading: string[];
  failed: string | null;
}

function filesStatus(els: HTMLElement[], top: HTMLElement, subject: HTMLElement, files: File[]): AttachStatus {
  const st: AttachStatus = { shown: [], missing: [], uploading: [], failed: null };
  for (const f of files) {
    const named = namedIn(els, f.name).filter(isVisible);
    if (!named.length) {
      st.missing.push(f.name);
      continue;
    }
    st.shown.push(f.name);
    const row = rowOf(named[0], top, subject);
    const text = normalize(row.innerText ?? '');
    const busy =
      UPLOADING_RE.test(text) ||
      Array.from(row.querySelectorAll('progress, [role="progressbar"]')).some((p) => isVisible(p));
    if (busy) st.uploading.push(f.name);
    if (ATTACH_ERROR_RE.test(text)) st.failed = `${f.name}: ${text.slice(0, 120)}`;
  }
  return st;
}

/** Files attached to the email itself: composer outside the body, not counting Zoho's Attach window. */
function attachStatus(c: Composer, files: File[]): AttachStatus {
  const dlg = findAttachDialog();
  const els = outsideBody(c).filter((el) => !dlg || !dlg.dialog.contains(el));
  return filesStatus(els, c.root, c.subject, files);
}

const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
const buttonText = (el: HTMLElement) => normalize(el.innerText ?? el.textContent ?? '');

/**
 * Zoho's Attach window (Desktop / My Attachments / ... tabs, "Upload files", Attach and Cancel buttons).
 * Files put into it are only uploaded there; its Attach button adds them to the email.
 */
function findAttachDialog(): { dialog: HTMLElement; attach: HTMLElement } | null {
  const attachBtns = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"]')).filter(
    (b) => isVisible(b) && /^attach$/i.test(buttonText(b)),
  );
  const hasCancel = (p: HTMLElement) =>
    Array.from(p.querySelectorAll<HTMLElement>('button, [role="button"]')).some((b) => isVisible(b) && /^cancel$/i.test(buttonText(b)));
  // The whole window, not just its button bar: it also holds the tabs, the file field or "Upload files".
  const isWindow = (p: HTMLElement) =>
    hasCancel(p) &&
    (!!p.querySelector('input[type="file"], [role="tab"], [role="tablist"]') || /upload files/i.test(p.innerText ?? ''));
  for (const attach of attachBtns) {
    const role = attach.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    if (role && isVisible(role)) return { dialog: role, attach };
    for (let p = attach.parentElement, i = 0; p && p !== document.body && i < 15; p = p.parentElement, i++) {
      if (isWindow(p)) return { dialog: p, attach };
    }
  }
  // Last resort: the smallest ancestor that also holds a Cancel button.
  for (const attach of attachBtns) {
    for (let p = attach.parentElement, i = 0; p && p !== document.body && i < 12; p = p.parentElement, i++) {
      if (hasCancel(p)) return { dialog: p, attach };
    }
  }
  return null;
}

function findAttachButton(root: HTMLElement): HTMLElement | null {
  return (
    Array.from(root.querySelectorAll<HTMLElement>('button, [role="button"], [title], [aria-label], [data-testid]')).find((el) => {
      if (!isVisible(el)) return false;
      const label = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''} ${el.getAttribute('data-testid') ?? ''} ${ownText(el)}`;
      return /attach/i.test(label) && !/(cloud|drive|link|inline|remove|delete)/i.test(label);
    }) ?? null
  );
}

/** "From desktop/computer" entry of an attach menu, if Zoho opened one. */
function findDesktopOption(): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"], li, button, [role="option"]')).find(
      (el) => isVisible(el) && /^(attach )?(from )?(desktop|computer|my computer|local( files)?|browse)/i.test(normalize(el.innerText ?? '')),
    ) ?? null
  );
}

const fileInputs = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));

/** Each method returns true if it handed the files to Zoho, false if it does not apply here. */
const ATTACH_METHODS: [string, (s: JobState, a: AttachState) => boolean | 'later'][] = [
  [
    "composer's file field",
    (s, a) => {
      const input = Array.from(s.c!.root.querySelectorAll<HTMLInputElement>('input[type="file"]')).find((i) => !i.disabled && !/image\/\*/.test(i.accept));
      if (!input) return false;
      step(`attach via file field ${describeEl(input)}`);
      giveFilesToInput(input, a.files);
      return true;
    },
  ],
  [
    'attach button, then its file field',
    (s, a) => {
      if (!a.clickedAttach) {
        const btn = findAttachButton(s.c!.root);
        if (!btn) return false;
        a.inputsBefore = new Set(fileInputs());
        step(`click attach button ${describeEl(btn)}`);
        realClick(btn);
        a.clickedAttach = true;
        return 'later';
      }
      const option = findDesktopOption();
      if (option) {
        step(`click attach option ${describeEl(option)}`);
        realClick(option);
      }
      const inputs = fileInputs().filter((i) => !i.disabled && !/image\/\*/.test(i.accept));
      const input = inputs.find((i) => !a.inputsBefore?.has(i)) ?? inputs.find((i) => s.c!.root.contains(i)) ?? null;
      if (!input) return option ? 'later' : false;
      step(`attach via file field ${describeEl(input)}`);
      giveFilesToInput(input, a.files);
      return true;
    },
  ],
  [
    'drop on the composer',
    (s, a) => {
      // Drop on the header area (above the body), so images are attached, not put inline.
      const target = (s.c!.subject.closest('div') as HTMLElement | null) ?? s.c!.root;
      step(`attach via drop on ${describeEl(target)}`);
      dropFiles(target, a.files);
      return true;
    },
  ],
];

/** Starts attaching on the first call, then reports progress until every file is uploaded. */
async function attachStep(s: JobState, sj: SendJob): Promise<StepReply> {
  const c = s.c!;
  if (!s.attach) {
    const metas = sj.attachments ?? [];
    const files: File[] = [];
    try {
      for (const m of metas) files.push(await loadAttachment(m));
    } catch (e) {
      return done({ kind: 'failed', message: `Could not load the attachment: ${String(e instanceof Error ? e.message : e)}. Draft left unsent.` });
    }
    s.attach = { files, startedAt: Date.now(), budgetMs: attachBudgetMs(metas), method: -1, methodAt: 0 };
    const a = s.attach;
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.type === 'characterData' ? [m.target] : Array.from(m.addedNodes)) {
          const text = normalize((n as HTMLElement).innerText ?? n.textContent ?? '');
          if (text && text.length < 200 && ATTACH_ERROR_RE.test(text)) a.error ??= text;
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    s.observers.push(obs);
    step(`attaching ${files.length} file(s), ${files.reduce((n, f) => n + f.size, 0)} bytes`);
  }
  const a = s.attach;
  const now = Date.now();
  const st = attachStatus(c, a.files);
  const failure = a.error ?? st.failed;
  if (failure) {
    step(`attachment error: ${failure}`);
    return done({ kind: 'failed', message: `Attachment upload failed: ${failure}. Draft left unsent.` });
  }

  // Zoho's Attach window: once it shows every file uploaded, click its Attach button.
  const dlg = findAttachDialog();
  if (dlg && a.handedOver && now - a.startedAt <= a.budgetMs) {
    const ds = filesStatus(
      Array.from(dlg.dialog.querySelectorAll<HTMLElement>('*')),
      dlg.dialog,
      c.subject,
      a.files,
    );
    if (ds.failed) {
      step(`attach window error: ${ds.failed}`);
      return done({ kind: 'failed', message: `Attachment upload failed: ${ds.failed}. Draft left unsent.` });
    }
    const listed = !ds.missing.length && !ds.uploading.length;
    // If Zoho lists the files in a way MailMate cannot read, click Attach anyway after a while;
    // the check that follows still makes sure the files are on the email before Send.
    a.handedOverAt ??= now;
    const fallback = !listed && !ds.uploading.length && now - a.handedOverAt > ATTACH_DIALOG_FALLBACK_MS;
    const ready = (listed || fallback) && !isDisabled(dlg.attach);
    if (ready && (!a.dialogAttachAt || now - a.dialogAttachAt > 5_000)) {
      if (a.dialogAttachAt) step('Attach window still open; clicking its Attach button again');
      else if (fallback) step(`file names not found in the Attach window (missing [${ds.missing.join(', ')}]); clicking Attach anyway`);
      step(`${listed ? 'files uploaded in the Attach window' : 'Attach window'}; click ${describeEl(dlg.attach)}`);
      realClick(dlg.attach);
      a.dialogAttachAt = now;
    }
    return wait();
  }

  if (!dlg && !st.missing.length && !st.uploading.length) {
    a.readySince ??= now;
    // Stay ready for a moment: Zoho may show the chip before its progress bar.
    if (now - a.readySince < 1_500) return wait();
    step(`attachments ready after ${Math.round((now - a.startedAt) / 1000)}s`);
    return next();
  }
  a.readySince = undefined;

  if (now - a.startedAt > a.budgetMs) {
    step(`attachments not ready: missing [${st.missing.join(', ')}], uploading [${st.uploading.join(', ')}]. Composer outline:\n${outline(c.root, 0, 4)}`);
    if (dlg) step(`Attach window still open. Outline:\n${outline(dlg.dialog, 0, 6)}`);
    return done({
      kind: 'failed',
      message: dlg
        ? "Zoho's Attach window did not finish (file not uploaded or not added to the email). Draft left unsent."
        : st.uploading.length
        ? `Attachments did not finish uploading in time (${st.uploading.join(', ')}). Draft left unsent.`
        : `Zoho did not show the attached files (${st.missing.join(', ')}). Draft left unsent.`,
    });
  }

  // Something is showing: Zoho took the files, so never try another method (it would attach twice).
  if (st.shown.length) return wait();

  if (a.method >= 0 && now - a.methodAt < ATTACH_METHOD_WAIT_MS) {
    // Method 1 clicked Zoho's attach button on an earlier call: hand over the files once its field shows up.
    if (a.method === 1 && a.clickedAttach && !a.handedOver && ATTACH_METHODS[1][1](s, a) === true) {
      a.handedOver = true;
      a.methodAt = now;
    }
    return wait();
  }
  for (let m = a.method + 1; m < ATTACH_METHODS.length; m++) {
    a.method = m;
    a.methodAt = now;
    a.clickedAttach = false;
    a.handedOver = false;
    const r = ATTACH_METHODS[m][1](s, a);
    if (r === true) a.handedOver = true;
    if (r) return wait();
    step(`attach method "${ATTACH_METHODS[m][0]}" not available`);
  }
  step(`no attach method worked. Composer outline:\n${outline(c.root, 0, 4)}`);
  return done({ kind: 'failed', message: 'Could not attach the files: Zoho did not take them. Draft left unsent. Copy the last run log (gear icon).' });
}

// ---------- One send, as short steps ----------
//
// The service worker drives the job: it calls one step, waits, calls the next.
// Each step here does its work at once and never waits on a page timer, so the
// job keeps its pace when the Zoho tab is in the background.

const INLINE_ERROR_RE = /(recipient|invalid (e-?mail )?address|specify at least|enter (a |an )?(valid )?(e-?mail|address))/i;
const LOCATE_TIMEOUT_MS = 15_000;
const TO_FIELD_TIMEOUT_MS = 3_000;
const SEND_CONFIRM_TIMEOUT_MS = 30_000;

interface JobState {
  jobId: string;
  email: string;
  openedAt: number;
  before: Set<HTMLInputElement>;
  c?: Composer;
  toArea?: HTMLElement;
  toLabelClickedAt?: number;
  bodyHtml?: string;
  dialogsBefore?: Set<HTMLElement>;
  clickedAt?: number;
  sentText: string | null;
  inlineError: string | null;
  reacted: boolean;
  usedShortcut: boolean;
  observers: MutationObserver[];
  /** Manual method: when the email was handed to the user, and when its composer was first seen closed. */
  armedAt?: number;
  goneAt?: number;
  sentAt?: number;
  attach?: AttachState;
}

let job: JobState | null = null;

const next = (): StepReply => ({ kind: 'next' });
const wait = (): StepReply => ({ kind: 'wait' });
const done = (outcome: SendOutcome): StepReply => ({ kind: 'done', outcome });

const COMMIT_ATTEMPTS: [string, (s: JobState, input: HTMLElement) => void][] = [
  [
    'suggestion matching the address',
    (s) => {
      const match = visibleOptions().find((o) => normalize(o.innerText).toLowerCase().includes(s.email));
      if (match) realClick(match);
    },
  ],
  ['Enter key', (_s, input) => key(input, 'Enter', 'Enter', 13)],
  ['blur', (_s, input) => forceBlur(input)],
  ['comma key', (_s, input) => typeKeys(input, ',')],
  ['Tab key', (_s, input) => key(input, 'Tab', 'Tab', 9)],
];

async function finish(reply: StepReply): Promise<StepReply> {
  if (reply.kind !== 'done') return reply;
  job?.observers.forEach((o) => o.disconnect());
  job = null;
  await saveRunLog(reply.outcome).catch(() => undefined);
  return reply;
}

/** Watches for Zoho's "sent" confirmation or an inline error. Observers are event-driven, so they work in a hidden tab. */
function watchForResult(s: JobState, c: Composer) {
  const textOf = (n: Node) => normalize((n as HTMLElement).innerText ?? n.textContent ?? '');
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      const nodes = m.type === 'characterData' ? [m.target] : Array.from(m.addedNodes);
      for (const n of nodes) {
        const t = textOf(n);
        if (!t || t.length > 150) continue;
        if (SENT_RE.test(t) && !NOT_SENT_RE.test(t)) {
          s.sentText = t;
          if (SENT_PHRASE_RE.test(t)) s.sentAt = Date.now();
        } else if (INLINE_ERROR_RE.test(t)) s.inlineError = t;
      }
    }
  });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  const reactObs = new MutationObserver(() => {
    s.reacted = true;
  });
  reactObs.observe(c.send, { attributes: true, attributeFilter: ['disabled', 'aria-disabled'] });
  s.observers.push(obs, reactObs);
}

/** Runs one step of a send job and says what the worker should do next. */
export async function runStep(sj: SendJob, stepName: SendStep, attempt = 0): Promise<StepReply> {
  if (stepName !== 'open' && job?.jobId !== sj.jobId) {
    // The tab was reloaded (or another job started) in the middle of this one.
    if (stepName === 'manualCheck') {
      return {
        kind: 'done',
        outcome: { kind: 'not_sent', message: 'The Zoho tab was reloaded while the email was waiting for you. Check the Sent folder.' },
      };
    }
    const afterSend = stepName === 'sendCheck';
    return {
      kind: 'done',
      outcome: afterSend
        ? { kind: 'needs_review', message: 'The Zoho tab was reloaded after Send was clicked. Check the Sent folder.' }
        : { kind: 'failed', message: 'The Zoho tab was reloaded during the send. Draft may be left unsent.' },
    };
  }
  try {
    return await finish(await doStep(sj, stepName, attempt));
  } catch (e) {
    const afterSend = !!job?.clickedAt;
    return finish(
      done(
        afterSend
          ? { kind: 'needs_review', message: `Unexpected error after Send was clicked: ${String(e)}. Check the Sent folder.` }
          : { kind: 'failed', message: `Unexpected error before sending: ${String(e)}` },
      ),
    );
  }
}

async function doStep(sj: SendJob, stepName: SendStep, attempt: number): Promise<StepReply> {
  switch (stepName) {
    case 'open': {
      job?.observers.forEach((o) => o.disconnect());
      runLog = [];
      runEmail = sj.email;
      job = {
        jobId: sj.jobId,
        email: sj.email.toLowerCase(),
        openedAt: Date.now(),
        before: new Set(visibleSubjects()),
        sentText: null,
        inlineError: null,
        reacted: false,
        usedShortcut: false,
        observers: [],
      };
      step(`tab ${document.visibilityState}`);
      const pre = findBlockingCondition();
      if (pre) return done({ kind: 'blocked', message: pre, afterSend: false });
      const newMail = findNewMailButton();
      if (!newMail) return done({ kind: 'failed', message: 'Zoho "New Mail" button not found. Is the Mail view open?' });
      step(`click New Mail ${describeEl(newMail)}`);
      realClick(newMail);
      return next();
    }

    case 'locate': {
      const s = job!;
      const subject = visibleSubjects().find((x) => !s.before.has(x));
      if (!subject) {
        if (Date.now() - s.openedAt > LOCATE_TIMEOUT_MS) {
          return done({ kind: 'failed', message: 'The New Mail composer did not open (no new Subject field appeared).' });
        }
        return wait();
      }
      const located = locate(subject);
      if (typeof located === 'string') return done({ kind: 'failed', message: `Unsupported composer layout: ${located}` });
      s.c = located;
      step(`composer found; Send ${describeEl(located.send)}; body in ${located.bodyDoc === document ? 'page' : 'iframe'}`);
      return next();
    }

    case 'fillTo': {
      const s = job!;
      const c = s.c!;
      let to = c.root.querySelector<HTMLElement>('input[data-testid="com_To_field"]') ?? findToField(c.root, c.subject);
      if (to && !isVisible(to)) to = null;
      if (!to) {
        if (s.toLabelClickedAt == null) {
          const label = findToLabel(c.root, c.subject);
          step(`no To input yet; To label ${describeEl(label)}`);
          if (!label?.parentElement) return done({ kind: 'failed', message: 'Recipient (To) field not found.' });
          realClick(label.parentElement);
          s.toLabelClickedAt = Date.now();
          return wait();
        }
        if (Date.now() - s.toLabelClickedAt > TO_FIELD_TIMEOUT_MS) return done({ kind: 'failed', message: 'Recipient (To) field not found.' });
        return wait();
      }
      s.toArea = toAreaOf(to, c.subject);
      step(`To input ${describeEl(to)}`);
      if (typedText(to) || recipientCommitted(s.toArea, s.email) === 'wrong') {
        return done({ kind: 'failed', message: 'The To field was not empty when the composer opened.' });
      }
      realClick(to);
      typeKeys(to, s.email);
      return next();
    }

    case 'commit': {
      const s = job!;
      const toArea = s.toArea!;
      const state = recipientCommitted(toArea, s.email);
      if (attempt === 0) {
        const opts = visibleOptions();
        step(
          `typed; input "${typedText(currentToInput(toArea))}"; ${opts.length} suggestion(s): ${opts
            .slice(0, 3)
            .map((o) => redact(normalize(o.innerText)).slice(0, 60))
            .join(' | ')}`,
        );
      } else {
        step(`commit via ${COMMIT_ATTEMPTS[attempt - 1][0]}: ${state}; input "${typedText(currentToInput(toArea))}"`);
      }
      if (state === 'yes') {
        step('recipient committed');
        return next();
      }
      if (state === 'wrong' || attempt >= COMMIT_ATTEMPTS.length) {
        step(`To row outline:\n${outline(toRowOf(toArea), 0, 6)}`);
        const opts2 = visibleOptions();
        if (opts2.length) step(`suggestion outline:\n${outline(opts2[0].parentElement ?? opts2[0], 0, 4)}`);
        return done({
          kind: 'failed',
          message:
            state === 'wrong'
              ? 'Recipient check failed: a different address is in the To field. Draft left unsent.'
              : 'Zoho did not accept the address as a recipient (no recipient chip appeared). Draft left unsent.',
        });
      }
      const input = currentToInput(toArea) ?? toArea;
      COMMIT_ATTEMPTS[attempt][1](s, input);
      return wait();
    }

    case 'fill': {
      const s = job!;
      const c = s.c!;
      setInputValue(c.subject, sj.subject);
      s.bodyHtml = sanitizeHtml(sj.bodyHtml);
      setBody(c.body, c.bodyDoc, s.bodyHtml);
      return next();
    }

    case 'attach':
      return attachStep(job!, sj);

    case 'verify': {
      const s = job!;
      const c = s.c!;
      if (s.attach) {
        const st = attachStatus(c, s.attach.files);
        if (findAttachDialog()) return done({ kind: 'failed', message: "Zoho's Attach window is still open. Draft left unsent." });
        if (st.missing.length || st.uploading.length) {
          return done({ kind: 'failed', message: `Attachment check failed (${[...st.missing, ...st.uploading].join(', ')}). Draft left unsent.` });
        }
      }
      if (recipientCommitted(s.toArea!, s.email) !== 'yes') {
        return done({ kind: 'failed', message: 'Recipient changed after filling the message. Draft left unsent.' });
      }
      if (c.subject.value !== sj.subject) return done({ kind: 'failed', message: 'Subject check failed: Zoho shows different text. Draft left unsent.' });
      if (textFingerprint(c.body.innerHTML) !== textFingerprint(s.bodyHtml!)) {
        return done({ kind: 'failed', message: 'Body check failed: the composer content differs from your message. Draft left unsent.' });
      }
      step('fields verified');
      const warn = findBlockingCondition();
      if (warn) return done({ kind: 'blocked', message: warn, afterSend: false });
      s.dialogsBefore = new Set(visibleDialogs());
      if (Array.from(s.dialogsBefore).some((d) => !d.contains(c.root) && !c.root.contains(d))) {
        return done({ kind: 'failed', message: 'An unexpected Zoho dialog is open. Draft left unsent.' });
      }
      return next();
    }

    case 'send': {
      const s = job!;
      const c = s.c!;
      if (!(await campaignStillWantsJob(sj))) {
        return done({ kind: 'aborted', message: 'Campaign paused or stopped before sending. Draft left unsent.' });
      }
      watchForResult(s, c);
      step(`click Send ${describeEl(c.send)}`);
      realClick(c.send);
      s.clickedAt = Date.now();
      return next();
    }

    case 'sendCheck': {
      const s = job!;
      const c = s.c!;
      const elapsed = Date.now() - s.clickedAt!;
      const block = findBlockingCondition();
      if (block) return done({ kind: 'blocked', message: block, afterSend: true });
      const composerGone = !isVisible(c.subject) || !c.root.isConnected;
      if (composerGone && s.sentText) {
        step(`composer closed; confirmation "${s.sentText}"`);
        return done({ kind: 'sent', message: s.sentText });
      }
      if (!composerGone) {
        const newDialog = visibleDialogs().find((d) => !s.dialogsBefore!.has(d));
        if (newDialog) {
          const t = normalize(newDialog.innerText).slice(0, 300);
          step(`dialog after Send: ${t}`);
          return done({ kind: 'failed', message: `Zoho did not send the message: ${t}`, recipientFault: true });
        }
        if (s.inlineError) {
          step(`inline error after Send: ${s.inlineError}`);
          return done({ kind: 'failed', message: `Zoho did not send the message: ${s.inlineError}` });
        }
        // No reaction at all after 5s: try Zoho's own keyboard shortcut (Ctrl+Enter) once.
        if (!s.usedShortcut && !s.reacted && !s.sentText && elapsed > 5_000) {
          s.usedShortcut = true;
          if (await campaignStillWantsJob(sj)) {
            step('no reaction to click; trying Ctrl+Enter');
            c.subject.focus();
            key(c.subject, 'Enter', 'Enter', 13, { ctrlKey: true });
          }
        }
      } else if (elapsed > 8_000 && !s.sentText) {
        step('composer closed but no "sent" confirmation seen');
        return done({ kind: 'needs_review', message: 'Composer closed but Zoho showed no "sent" confirmation. Check the Sent folder before resuming.' });
      }
      if (elapsed < SEND_CONFIRM_TIMEOUT_MS) return wait();
      step(`composer still open after 30s. Composer outline:\n${outline(c.root, 0, 3)}`);
      return done({
        kind: 'needs_review',
        message:
          'Send was clicked but Zoho did not react and the draft is still open, so it was most likely not sent. Check Sent, then copy the last run log (gear icon).',
      });
    }
    case 'arm': {
      // Manual method: the email is filled and verified; the user clicks Send in Zoho.
      const s = job!;
      watchForResult(s, s.c!);
      s.armedAt = Date.now();
      step('email ready; waiting for you to click Send in Zoho');
      return next();
    }

    case 'manualCheck': {
      const s = job!;
      const c = s.c!;
      const detached = !c.root.isConnected;
      if (!detached && isVisible(c.subject)) {
        s.goneAt = undefined;
        return wait();
      }
      s.goneAt ??= Date.now();
      // Only a real confirmation sentence close to the moment the composer closed counts.
      if (s.sentAt && s.sentAt >= s.goneAt - 10_000) {
        step(`you sent it; confirmation "${s.sentText}"`);
        return done({ kind: 'sent', message: s.sentText });
      }
      // Hidden but still there: the user may just have switched to another Zoho view.
      if (!detached) return wait();
      // Zoho may show its confirmation a moment after the composer closes.
      if (Date.now() - s.goneAt < 4_000) return wait();
      step('composer closed without a "sent" confirmation');
      return done({
        kind: 'not_sent',
        message: 'The email was closed in Zoho without a "sent" confirmation (discarded or saved as draft?). If you did send it, choose Mark as sent.',
      });
    }
  }
}

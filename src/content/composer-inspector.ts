import type { ComposerInspection, InspectedElement, SendChainNode } from '../types';
import { findSendButton } from './composer-controller';

// SPIKE TOOL (read-only). Describes the structure of an open Zoho composer so
// stable selectors can be chosen. It never fills, clicks or sends anything,
// and never reports field values — only their lengths.

const ROLE_PATTERNS: [InspectedElement['role'], RegExp][] = [
  ['send', /^\s*send\s*$/i],
  ['subject', /subject/i],
  ['to', /(^|\b)(to|recipient)s?(\b|$)/i],
  ['from', /(^|\b)from(\b|$)/i],
];

function isButtonLike(el: Element): boolean {
  return el.tagName === 'BUTTON' || el.getAttribute('role') === 'button';
}

function labelOf(el: Element): string {
  return [
    el.getAttribute('aria-label'),
    el.getAttribute('placeholder'),
    el.getAttribute('name'),
    el.getAttribute('title'),
    el.id,
    isButtonLike(el) ? (el.textContent ?? '').trim().slice(0, 30) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function guessRole(el: Element): InspectedElement['role'] {
  const label = labelOf(el);
  for (const [role, re] of ROLE_PATTERNS) if (re.test(label)) return role;
  if ((el as HTMLElement).isContentEditable || el.tagName === 'BODY') return 'body';
  return 'unknown';
}

function cssPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && parts.length < 8) {
    const tag = cur.tagName.toLowerCase();
    if (cur.id) {
      parts.unshift(`${tag}#${CSS.escape(cur.id)}`);
      break;
    }
    const parent: Element | null = cur.parentElement;
    let part = tag;
    if (parent) {
      const node: Element = cur;
      const same = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    cur = parent;
  }
  return parts.join(' > ');
}

function describe(el: Element, inIframe: boolean): InspectedElement {
  const h = el as HTMLElement;
  const data: Record<string, string> = {};
  for (const a of Array.from(el.attributes)) {
    // Skip data attributes that may carry addresses or content.
    if (a.name.startsWith('data-') && !a.value.includes('@') && a.value.length < 80) data[a.name] = a.value;
  }
  const value =
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
      ? el.value
      : h.isContentEditable
        ? h.innerText
        : '';
  const r = h.getBoundingClientRect();
  return {
    role: guessRole(el),
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute('type'),
    id: el.id || null,
    name: el.getAttribute('name'),
    ariaLabel: el.getAttribute('aria-label'),
    ariaRole: el.getAttribute('role'),
    placeholder: el.getAttribute('placeholder'),
    title: el.getAttribute('title'),
    contentEditable: h.isContentEditable,
    inIframe,
    dataAttributes: data,
    classList: Array.from(el.classList).slice(0, 10),
    visible: r.width > 0 && r.height > 0,
    valueLength: value.length,
    buttonText: isButtonLike(el) ? (el.textContent ?? '').trim().slice(0, 30) || null : null,
    cssPath: cssPath(el),
  };
}

const FIELD_SELECTOR = 'input:not([type="hidden"]), textarea, [contenteditable="true"], [contenteditable=""]';
const BUTTON_SELECTOR = 'button, [role="button"]';

export function inspectComposer(): ComposerInspection {
  const notes: string[] = [];
  const candidates: InspectedElement[] = [];

  const collect = (root: Document, inIframe: boolean) => {
    for (const el of Array.from(root.querySelectorAll(FIELD_SELECTOR))) {
      // Skip anything inside message list structures.
      if (el.closest('[role="grid"], [role="listbox"]')) continue;
      candidates.push(describe(el, inIframe));
    }
    for (const el of Array.from(root.querySelectorAll(BUTTON_SELECTOR))) {
      if (/^\s*send\b/i.test(labelOf(el))) candidates.push(describe(el, inIframe));
    }
  };

  collect(document, false);

  const iframes = Array.from(document.querySelectorAll('iframe')).map((f) => {
    let sameOrigin = false;
    let hasEditableBody = false;
    try {
      const doc = f.contentDocument;
      if (doc) {
        sameOrigin = true;
        hasEditableBody = !!doc.body?.isContentEditable || doc.designMode === 'on';
        if (hasEditableBody && doc.body) candidates.push(describe(doc.body, true));
        collect(doc, true);
      }
    } catch {
      /* cross-origin iframe */
    }
    return { src: f.getAttribute('src'), id: f.id || null, sameOrigin, hasEditableBody };
  });

  // Describe every visible element whose own text or label starts with "Send".
  const sendChains: SendChainNode[][] = [];
  const chosen = findSendButton(document)?.target ?? null;
  const sendish = Array.from(document.querySelectorAll<HTMLElement>('*')).filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const own = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join(' ')
      .trim();
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    return /^send/i.test(own) || /^send/i.test(label);
  });
  for (const el of sendish.slice(0, 6)) {
    const chain: SendChainNode[] = [];
    let cur: HTMLElement | null = el;
    for (let i = 0; cur && i < 6; i++, cur = cur.parentElement) {
      const data: Record<string, string> = {};
      for (const a of Array.from(cur.attributes)) {
        if (a.name.startsWith('data-') && !a.value.includes('@') && a.value.length < 80) data[a.name] = a.value;
      }
      chain.push({
        tag: cur.tagName.toLowerCase(),
        id: cur.id || null,
        role: cur.getAttribute('role'),
        tabindex: cur.getAttribute('tabindex'),
        title: cur.getAttribute('title'),
        ariaLabel: cur.getAttribute('aria-label'),
        ownText: Array.from(cur.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? '')
          .join(' ')
          .trim()
          .slice(0, 30),
        classList: Array.from(cur.classList).slice(0, 10),
        dataAttributes: data,
        hasOnclick: typeof (cur as HTMLElement & { onclick: unknown }).onclick === 'function',
        disabled: cur.hasAttribute('disabled') || cur.getAttribute('aria-disabled') === 'true',
        chosenTarget: cur === chosen,
      });
    }
    sendChains.push(chain);
  }
  if (!chosen) notes.push('MailMate could not pick a Send button.');

  if (!candidates.some((c) => c.role === 'subject')) notes.push('No subject field found. Is a New Mail composer open?');
  if (!candidates.some((c) => c.role === 'send')) notes.push('No Send button found.');
  if (!candidates.some((c) => c.role === 'body')) notes.push('No editable body found (may be in a cross-origin iframe).');

  return {
    url: location.origin + location.pathname,
    pathHash: location.hash.split('/').slice(0, 2).join('/'),
    title: document.title.includes('@') ? '(redacted)' : document.title,
    timestamp: new Date().toISOString(),
    iframes,
    candidates,
    sendChains,
    notes,
  };
}

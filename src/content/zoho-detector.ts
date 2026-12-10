import type { ConnectionStatus, ZohoStatus } from '../types';

// Detects whether this page is a supported, authenticated Zoho Mail app page.
// Only inspects page structure and the visible header — never mailbox content.

type DetectedStatus = Omit<ZohoStatus, 'tabId' | 'url' | 'updatedAt'>;

const SECURITY_CHALLENGE_SELECTORS = [
  'iframe[src*="captcha" i]',
  'iframe[src*="recaptcha" i]',
  '[id*="captcha" i]',
  '[class*="captcha" i]',
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isVisible(el: Element): boolean {
  const r = (el as HTMLElement).getBoundingClientRect?.();
  return !!r && r.width > 0 && r.height > 0;
}

function hasSecurityChallenge(): boolean {
  return SECURITY_CHALLENGE_SELECTORS.some((s) =>
    Array.from(document.querySelectorAll(s)).some(isVisible),
  );
}

/**
 * Best-effort account detection. Selectors are provisional until the composer
 * spike confirms where Zoho exposes the signed-in address. Returns null rather
 * than guessing.
 */
function readAccount(): string | null {
  const candidates = document.querySelectorAll<HTMLElement>(
    '[data-email], [aria-label*="@"], [title*="@"]',
  );
  for (const el of Array.from(candidates).slice(0, 50)) {
    // Only trust header/profile areas, never message lists or reading panes.
    if (el.closest('[role="grid"], [role="listbox"], [role="list"], table')) continue;
    const v = (el.dataset.email || el.getAttribute('aria-label') || el.title || '').trim();
    if (EMAIL_RE.test(v)) return v.toLowerCase();
  }
  return null;
}

/** Provisional composer heuristic; replaced by confirmed selectors after the spike. */
export function isComposerOpen(): boolean {
  const subject = document.querySelector(
    'input[aria-label*="subject" i], input[placeholder*="subject" i], input[name*="subject" i]',
  );
  return !!subject && isVisible(subject);
}

export function detect(): DetectedStatus {
  const host = location.hostname;
  const path = location.pathname;
  const hash = location.hash;

  if (host !== 'mail.zoho.com' && host !== 'workplace.zoho.com') {
    return { connection: 'not_detected', account: null, composerOpen: false, detail: `Unsupported host: ${host}` };
  }

  let connection: ConnectionStatus = 'connected';
  let detail: string | null = null;

  // Standalone Zoho Mail lives under mail.zoho.com/zm/; Zoho Workplace shows
  // Mail at workplace.zoho.com/#mail_app/...
  const inMailApp =
    host === 'mail.zoho.com' ? path.startsWith('/zm') : hash.startsWith('#mail_app');

  if (hasSecurityChallenge()) {
    connection = 'attention_required';
    detail = 'A security check (CAPTCHA or verification) is visible in Zoho Mail. Resolve it manually.';
  } else if (!inMailApp) {
    connection = 'not_detected';
    detail =
      host === 'workplace.zoho.com'
        ? 'Zoho Workplace is open but not on Mail. Click "Mail" in the top bar.'
        : `Not on the Zoho Mail app (path ${path}). Open https://mail.zoho.com/zm/`;
  }

  return {
    connection,
    account: connection === 'connected' ? readAccount() : null,
    composerOpen: connection === 'connected' ? isComposerOpen() : false,
    detail,
  };
}

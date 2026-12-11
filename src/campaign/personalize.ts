// Recipient names: tidying, guessing from an address, and filling the {Name}
// placeholder into each email. Pure functions (unit-tested), no DOM.

import { escapeHtml } from './rich-text';

export type NameFormat = 'first' | 'full';

/** What the editor inserts. Matching ignores case and inner spaces: {name}, { Name }. */
export const NAME_TOKEN = '{Name}';
const TOKEN = /\{\s*name\s*\}/i;
const TOKEN_G = /\{\s*name\s*\}/gi;
/** The token with the spaces before it, removed when there is nothing to put in. */
const TOKEN_WITH_SPACE_G = /(?:[ \t ]|&nbsp;)*\{\s*name\s*\}/gi;

export function hasNameToken(s: string | null | undefined): boolean {
  return !!s && TOKEN.test(s);
}

function titleWord(w: string): string {
  // Anne-Marie, O'Brien: capitalise after a hyphen or apostrophe too.
  return w.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/**
 * Tidies a name as typed or imported: quotes and extra spaces removed, ALL CAPS
 * or all lowercase turned into Title Case (mixed case is kept as written).
 * Returns undefined when nothing usable is left.
 */
export function cleanName(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let s = raw.replace(/[\s ]+/g, ' ').trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
  if (!s || s.includes('@') || !/\p{L}/u.test(s)) return undefined;
  if (s.length > 80) s = s.slice(0, 80).trim();
  const letters = s.replace(/[^\p{L}]/gu, '');
  if (letters === letters.toUpperCase() || letters === letters.toLowerCase()) s = s.split(' ').map(titleWord).join(' ');
  return s;
}

const TITLES = /^(mr|mrs|ms|miss|mx|dr|prof)\.?$/i;

/** "Anna Lee" → "Anna"; "Lee, Anna" → "Anna"; "Dr. Anna Lee" → "Anna". */
export function firstName(full: string): string {
  const s = full.includes(',') ? full.slice(full.indexOf(',') + 1).trim() || full : full;
  const words = s.split(' ').filter(Boolean);
  const w = words.find((x) => !TITLES.test(x)) ?? words[0] ?? '';
  return w.replace(/[,;]+$/, '');
}

/** Name used in the emails, or undefined. Guessed names count only once you accept them. */
export function recipientName(r: { name?: string; nameGuessed?: boolean }, format: NameFormat): string | undefined {
  if (!r.name || r.nameGuessed) return undefined;
  const n = format === 'first' ? firstName(r.name) : r.name;
  return n || undefined;
}

/** Shared mailboxes that never have a person's name in them. */
const ROLE = new Set(
  (
    'info sales support admin administrator contact hello hi office team noreply no-reply donotreply billing accounts accounting ' +
    'finance hr jobs careers recruiting marketing help mail email enquiries enquiry inquiries inquiry service services webmaster ' +
    'postmaster hostmaster abuse security privacy legal press media news newsletter orders order shop store booking bookings ' +
    'reception frontdesk general feedback customerservice customercare care partners partner invoices invoice payments notifications'
  ).split(' '),
);

/**
 * Best guess at a person's name from an address: anna.lee@x → "Anna Lee",
 * anna@x → "Anna". Returns undefined for role addresses (info@, sales@ …),
 * initials (j.smith@) and addresses without a recognisable word.
 */
export function guessName(email: string): string | undefined {
  const local = email.split('@')[0]?.split('+')[0]?.toLowerCase() ?? '';
  if (!local || ROLE.has(local) || ROLE.has(local.replace(/\d+/g, ''))) return undefined;
  const parts = local.split(/[._-]+/).map((p) => p.replace(/\d+/g, ''));
  if (parts.some((p) => ROLE.has(p))) return undefined;
  if ((parts[0] ?? '').length < 2 || !/^[a-z]+$/.test(parts[0])) return undefined;
  const words = parts.filter((p) => p.length >= 2 && /^[a-z]+$/.test(p)).slice(0, 2);
  return words.length ? words.map(titleWord).join(' ') : undefined;
}

/** Fills {Name} in plain text (the subject). With no name and no fallback, the placeholder and the space before it go. */
export function fillText(text: string, name: string | undefined, fallback: string): string {
  const value = name ?? fallback.trim();
  if (value) return text.replace(TOKEN_G, value);
  return text.replace(TOKEN_WITH_SPACE_G, '').replace(/^[\s,]+/, '');
}

/** Fills {Name} in the email body HTML. The name is escaped, so it can never add markup. */
export function fillHtml(html: string, name: string | undefined, fallback: string): string {
  const value = name ?? fallback.trim();
  if (value) return html.replace(TOKEN_G, escapeHtml(value));
  return html.replace(TOKEN_WITH_SPACE_G, '');
}

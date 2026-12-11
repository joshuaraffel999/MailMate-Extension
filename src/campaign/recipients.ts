// Recipient parsing, validation and de-duplication. Pure functions (unit-tested).

import { cleanName } from './personalize';

// Pragmatic address check: one @, no spaces, a dot in the domain, sane characters.
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function normalizeEmail(raw: string): string {
  return raw.trim().replace(/^mailto:/i, '').replace(/^<|>$/g, '').toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email) && !email.includes('..');
}

export interface ParsedRecipients {
  valid: string[];
  invalid: string[];
  /** Addresses dropped because they were already present (in the input or the existing list). */
  duplicates: string[];
}

/** One raw address, with the name that came with it (if any). */
export interface Entry {
  raw: string;
  name?: string;
}

export interface ParsedEntries {
  valid: { email: string; name?: string }[];
  invalid: string[];
  duplicates: string[];
  /** Names that came with an address already in the list, by address (first one wins). */
  names: Map<string, string>;
}

/** Classify entries against an existing list. Order of first appearance is preserved. */
export function classifyEntries(entries: Entry[], existing: Iterable<string> = []): ParsedEntries {
  const seen = new Set(Array.from(existing, (e) => e.toLowerCase()));
  const out: ParsedEntries = { valid: [], invalid: [], duplicates: [], names: new Map() };
  for (const { raw, name } of entries) {
    if (!raw.trim()) continue;
    const email = normalizeEmail(raw);
    if (!isValidEmail(email)) {
      out.invalid.push(raw.trim());
    } else if (seen.has(email)) {
      out.duplicates.push(email);
      if (name && !out.names.has(email)) out.names.set(email, name);
    } else {
      seen.add(email);
      out.valid.push(name ? { email, name } : { email });
    }
  }
  return out;
}

/** Classify raw entries against an existing list. Order of first appearance is preserved. */
export function classify(rawEntries: string[], existing: Iterable<string> = []): ParsedRecipients {
  const r = classifyEntries(rawEntries.map((raw) => ({ raw })), existing);
  return { valid: r.valid.map((v) => v.email), invalid: r.invalid, duplicates: r.duplicates };
}

/** Split pasted text on commas, semicolons, whitespace or new lines. */
export function splitPasted(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

const ANGLE = /([^<>]*?)<\s*([^<>\s]*@[^<>\s]*)\s*>/g;

/** Words between addresses: the addresses in them, and the words after the last one as a name. */
function splitLead(lead: string): { emails: string[]; name?: string } {
  const fields = lead.split(/[,;\t]/);
  const last = fields.pop() ?? '';
  const emails = splitPasted(fields.join(','));
  const words = last.trim().split(/\s+/).filter(Boolean);
  const nameWords: string[] = [];
  for (const w of words) {
    if (w.includes('@')) {
      emails.push(...nameWords.splice(0), w);
    } else nameWords.push(w);
  }
  return { emails, name: cleanName(nameWords.join(' ')) };
}

/**
 * Pasted addresses with optional names. Each line may hold:
 * - `Anna Lee <anna@acme.com>` (several per line, separated by commas)
 * - one address with a name next to it: `anna@acme.com, Anna` or `Anna Lee  anna@acme.com`
 * - any number of bare addresses separated by commas, spaces or semicolons.
 */
export function parsePasted(text: string): Entry[] {
  const out: Entry[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (/<[^<>\s]*@[^<>\s]*>/.test(line)) {
      let last = 0;
      for (const m of line.matchAll(ANGLE)) {
        const lead = splitLead(m[1]);
        lead.emails.forEach((raw) => out.push({ raw }));
        out.push(lead.name ? { raw: m[2], name: lead.name } : { raw: m[2] });
        last = (m.index ?? 0) + m[0].length;
      }
      splitPasted(line.slice(last)).forEach((raw) => out.push({ raw }));
      continue;
    }
    const tokens = splitPasted(line);
    const emails = tokens.filter((t) => t.includes('@'));
    if (emails.length === 1 && tokens.length > 1) {
      const rest = line.replace(emails[0], '\u0000');
      // With separators, the name is the first field that is not the address; otherwise all the other words.
      const fields = /[,;\t]/.test(rest) ? rest.split(/[,;\t]/).map((f) => f.replace('\u0000', '').trim()) : [rest.replace('\u0000', '')];
      const name = cleanName(fields.find((f) => f.trim()));
      out.push(name ? { raw: emails[0], name } : { raw: emails[0] });
    } else tokens.forEach((raw) => out.push({ raw }));
  }
  return out;
}

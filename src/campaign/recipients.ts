// Recipient parsing, validation and de-duplication. Pure functions (unit-tested).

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

/** Classify raw entries against an existing list. Order of first appearance is preserved. */
export function classify(rawEntries: string[], existing: Iterable<string> = []): ParsedRecipients {
  const seen = new Set(Array.from(existing, (e) => e.toLowerCase()));
  const out: ParsedRecipients = { valid: [], invalid: [], duplicates: [] };
  for (const raw of rawEntries) {
    if (!raw.trim()) continue;
    const email = normalizeEmail(raw);
    if (!isValidEmail(email)) {
      out.invalid.push(raw.trim());
    } else if (seen.has(email)) {
      out.duplicates.push(email);
    } else {
      seen.add(email);
      out.valid.push(email);
    }
  }
  return out;
}

/** Split pasted text on commas, semicolons, whitespace or new lines. */
export function splitPasted(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

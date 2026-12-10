import { describe, expect, it } from 'vitest';
import { classify, isValidEmail, splitPasted } from '../src/campaign/recipients';
import { analyzeCsv, columnValues, parseCsv } from '../src/csv/import-parser';
import { capAvailableAt, DAY_MS, effectiveCap, sendsInLastDay, validateSending, windowOpensAt } from '../src/campaign/limits';
import { DEFAULT_SENDING } from '../src/types';

describe('recipients', () => {
  it('validates addresses', () => {
    expect(isValidEmail('a.b@example.com')).toBe(true);
    expect(isValidEmail('bad@')).toBe(false);
    expect(isValidEmail('no at.com')).toBe(false);
    expect(isValidEmail('a..b@example.com')).toBe(false);
  });
  it('splits pasted text and classifies with duplicates', () => {
    const raw = splitPasted('A@x.com, b@x.com;\na@X.com  junk\nc@x.com');
    const r = classify(raw, ['c@x.com']);
    expect(r.valid).toEqual(['a@x.com', 'b@x.com']);
    expect(r.duplicates).toEqual(['a@x.com', 'c@x.com']);
    expect(r.invalid).toEqual(['junk']);
  });
});

describe('csv', () => {
  it('parses quotes and CRLF', () => {
    expect(parseCsv('email,name\r\n"a@x.com","Doe, J"\r\n')).toEqual([['email', 'name'], ['a@x.com', 'Doe, J']]);
  });
  it('finds the email column by header', () => {
    const t = analyzeCsv('name,Email\nAnn,ann@x.com\nBob,bob@x.com');
    expect(t.emailColumn).toBe(1);
    expect(columnValues(t, 1)).toEqual(['ann@x.com', 'bob@x.com']);
  });
  it('handles header-less files', () => {
    const t = analyzeCsv('ann@x.com\nbob@x.com');
    expect(t.hasHeader).toBe(false);
    expect(columnValues(t, t.emailColumn)).toEqual(['ann@x.com', 'bob@x.com']);
  });
});

describe('limits', () => {
  it('computes cap and rolling window', () => {
    expect(effectiveCap({ ...DEFAULT_SENDING, capPreset: 80 })).toBe(80);
    expect(effectiveCap({ ...DEFAULT_SENDING, capPreset: 'custom', capCustom: 7 })).toBe(7);
    const now = 10 * DAY_MS;
    const h = [now - DAY_MS - 1, now - 5000, now - 4000, now - 3000];
    expect(sendsInLastDay(h, now)).toBe(3);
    expect(capAvailableAt(h, 4, now)).toBeNull();
    expect(capAvailableAt(h, 3, now)).toBe(now - 5000 + DAY_MS);
    expect(capAvailableAt(h, 2, now)).toBe(now - 4000 + DAY_MS);
  });
  it('validates settings', () => {
    expect(validateSending({ ...DEFAULT_SENDING, capPreset: 'custom', capCustom: 0 })).toMatch(/positive/);
    expect(validateSending({ ...DEFAULT_SENDING, intervalSeconds: 10 })).toMatch(/0.5 and 120/);
    expect(validateSending(DEFAULT_SENDING)).toBeNull();
  });
  it('sending window, including overnight windows', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 2, h, m).getTime();
    const day = { ...DEFAULT_SENDING, windowEnabled: true, windowStart: '09:00', windowEnd: '17:00' };
    expect(windowOpensAt(day, at(10))).toBeNull();
    expect(windowOpensAt(day, at(8))).toBe(at(9));
    expect(windowOpensAt(day, at(18))).toBe(new Date(2026, 11, 3, 9).getTime());
    const night = { ...day, windowStart: '22:00', windowEnd: '06:00' };
    expect(windowOpensAt(night, at(23))).toBeNull();
    expect(windowOpensAt(night, at(3))).toBeNull();
    expect(windowOpensAt(night, at(12))).toBe(at(22));
  });
});

import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS, type SendingSettings } from '../types';

export const DAY_MS = 24 * 60 * 60 * 1000;

export function effectiveCap(s: SendingSettings): number {
  return s.capPreset === 'custom' ? Math.max(0, Math.floor(s.capCustom ?? 0)) : s.capPreset;
}

/** Confirmed sends in the rolling 24h window ending at `now`. */
export function sendsInLastDay(history: number[], now: number): number {
  return history.filter((t) => now - t < DAY_MS).length;
}

/** When the rolling-24h cap frees up again, or null if a send is allowed now. */
export function capAvailableAt(history: number[], cap: number, now: number): number | null {
  const recent = history.filter((t) => now - t < DAY_MS).sort((a, b) => a - b);
  if (recent.length < cap) return null;
  // The (recent.length - cap + 1)-th oldest send must age out.
  return recent[recent.length - cap] + DAY_MS;
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Returns null if `now` is inside the sending window (or the window is off),
 * otherwise the epoch ms when the window next opens. Local time zone.
 * Supports windows that cross midnight (e.g. 22:00-06:00).
 */
export function windowOpensAt(s: SendingSettings, now: number): number | null {
  if (!s.windowEnabled) return null;
  const start = minutesOf(s.windowStart);
  const end = minutesOf(s.windowEnd);
  if (start === end) return null;
  const d = new Date(now);
  const cur = d.getHours() * 60 + d.getMinutes();
  const inside = start < end ? cur >= start && cur < end : cur >= start || cur < end;
  if (inside) return null;
  const next = new Date(now);
  next.setHours(Math.floor(start / 60), start % 60, 0, 0);
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

export function validateSending(s: SendingSettings): string | null {
  if (s.capPreset === 'custom') {
    if (!Number.isInteger(s.capCustom) || (s.capCustom ?? 0) <= 0) return 'Custom cap must be a positive whole number.';
  }
  if (!Number.isFinite(s.intervalSeconds) || s.intervalSeconds < MIN_INTERVAL_SECONDS || s.intervalSeconds > MAX_INTERVAL_SECONDS)
    return 'Interval must be between 0.5 and 120 minutes.';
  if (s.windowEnabled && s.windowStart === s.windowEnd) return 'Sending window start and end must differ.';
  return null;
}

export function timeZoneName(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The range a wait is drawn from, in seconds. Fixed mode: min === max. */
export function intervalRange(s: SendingSettings): { min: number; max: number } {
  const base = s.intervalSeconds;
  if (!s.intervalRandom) return { min: base, max: base };
  const clamp = (v: number) => Math.min(MAX_INTERVAL_SECONDS, Math.max(MIN_INTERVAL_SECONDS, v));
  return { min: clamp(base * 0.5), max: clamp(base * 1.5) };
}

/** The wait before the next send, in ms. Random mode picks a new value every call. */
export function nextDelayMs(s: SendingSettings, rand: () => number = Math.random): number {
  const { min, max } = intervalRange(s);
  return Math.round((min + (max - min) * rand()) * 1000);
}

/** Parses minutes typed by the user; returns seconds, or null if invalid / out of range. */
export function parseIntervalMinutes(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const sec = Math.round(Number(t) * 60);
  return sec >= MIN_INTERVAL_SECONDS && sec <= MAX_INTERVAL_SECONDS ? sec : null;
}

/** Checks a set of files against MailMate's attachment limits. Returns an error or null. */
export function validateAttachments(files: { name: string; size: number }[]): string | null {
  if (files.length > MAX_ATTACHMENTS) return `At most ${MAX_ATTACHMENTS} files per email.`;
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_ATTACHMENT_BYTES) return `Attachments total ${formatBytes(total)}; the limit is ${formatBytes(MAX_ATTACHMENT_BYTES)}.`;
  if (files.some((f) => f.size === 0)) return 'Empty files cannot be attached.';
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${String(Math.round((n / (1024 * 1024)) * 10) / 10)} MB`;
}

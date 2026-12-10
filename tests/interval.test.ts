import { describe, expect, it } from 'vitest';
import { intervalRange, nextDelayMs, parseIntervalMinutes, validateSending } from '../src/campaign/limits';
import { DEFAULT_SENDING } from '../src/types';

describe('interval', () => {
  it('parses typed minutes within 0.5–120', () => {
    expect(parseIntervalMinutes('2.5')).toBe(150);
    expect(parseIntervalMinutes('0.5')).toBe(30);
    expect(parseIntervalMinutes('120')).toBe(7200);
    expect(parseIntervalMinutes('1,5')).toBe(90);
    expect(parseIntervalMinutes(' 3 ')).toBe(180);
    expect(parseIntervalMinutes('0.4')).toBeNull();
    expect(parseIntervalMinutes('121')).toBeNull();
    expect(parseIntervalMinutes('')).toBeNull();
    expect(parseIntervalMinutes('abc')).toBeNull();
    expect(parseIntervalMinutes('-1')).toBeNull();
  });

  it('validates the stored range', () => {
    expect(validateSending({ ...DEFAULT_SENDING, intervalSeconds: 30 })).toBeNull();
    expect(validateSending({ ...DEFAULT_SENDING, intervalSeconds: 7200 })).toBeNull();
    expect(validateSending({ ...DEFAULT_SENDING, intervalSeconds: 29 })).toMatch(/0.5 and 120/);
    expect(validateSending({ ...DEFAULT_SENDING, intervalSeconds: 7201 })).toMatch(/0.5 and 120/);
    expect(validateSending({ ...DEFAULT_SENDING, intervalSeconds: NaN })).toMatch(/0.5 and 120/);
  });

  it('fixed mode always waits the interval', () => {
    const s = { ...DEFAULT_SENDING, intervalSeconds: 240, intervalRandom: false };
    expect(nextDelayMs(s, () => 0)).toBe(240_000);
    expect(nextDelayMs(s, () => 0.99)).toBe(240_000);
  });

  it('random mode waits between half and 1.5x the interval', () => {
    const s = { ...DEFAULT_SENDING, intervalSeconds: 240, intervalRandom: true };
    expect(intervalRange(s)).toEqual({ min: 120, max: 360 });
    expect(nextDelayMs(s, () => 0)).toBe(120_000);
    expect(nextDelayMs(s, () => 0.5)).toBe(240_000);
    expect(nextDelayMs(s, () => 1)).toBe(360_000);
    for (let i = 0; i < 200; i++) {
      const d = nextDelayMs(s);
      expect(d).toBeGreaterThanOrEqual(120_000);
      expect(d).toBeLessThanOrEqual(360_000);
    }
  });

  it('random range is clamped to 0.5–120 min', () => {
    expect(intervalRange({ ...DEFAULT_SENDING, intervalSeconds: 30, intervalRandom: true })).toEqual({ min: 30, max: 45 });
    expect(intervalRange({ ...DEFAULT_SENDING, intervalSeconds: 7200, intervalRandom: true })).toEqual({ min: 3600, max: 7200 });
  });
});

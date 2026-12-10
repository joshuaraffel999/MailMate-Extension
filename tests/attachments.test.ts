import { describe, expect, it } from 'vitest';
import { formatBytes, validateAttachments } from '../src/campaign/limits';
import { attachBudgetMs, jobTimeoutMs, JOB_TIMEOUT_MS, MAX_ATTACHMENT_BYTES } from '../src/types';

const MB = 1024 * 1024;
const f = (size: number, name = 'a.pdf') => ({ id: name, name, size, type: 'application/pdf' });

describe('attachments', () => {
  it('accepts up to 5 files and 20 MB', () => {
    expect(validateAttachments([])).toBeNull();
    expect(validateAttachments([f(MB), f(2 * MB)])).toBeNull();
    expect(validateAttachments([f(MAX_ATTACHMENT_BYTES)])).toBeNull();
    expect(validateAttachments(Array.from({ length: 5 }, (_, i) => f(10, `f${i}`)))).toBeNull();
  });

  it('rejects too many, too large and empty files', () => {
    expect(validateAttachments(Array.from({ length: 6 }, (_, i) => f(10, `f${i}`)))).toMatch(/At most 5/);
    expect(validateAttachments([f(MAX_ATTACHMENT_BYTES), f(1)])).toMatch(/limit is 20 MB/);
    expect(validateAttachments([f(0)])).toMatch(/Empty/);
  });

  it('formats sizes', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(3.4 * MB)).toBe('3.4 MB');
  });

  it('gives uploads 60s plus 10s per MB, at most 3 minutes', () => {
    expect(attachBudgetMs([])).toBe(0);
    expect(attachBudgetMs([f(500)])).toBe(70_000);
    expect(attachBudgetMs([f(3.4 * MB)])).toBe(100_000);
    expect(attachBudgetMs([f(20 * MB)])).toBe(180_000);
    expect(jobTimeoutMs([])).toBe(JOB_TIMEOUT_MS);
    expect(jobTimeoutMs([f(MB)])).toBe(JOB_TIMEOUT_MS + 70_000);
  });
});

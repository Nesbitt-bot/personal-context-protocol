import { expect, it } from 'vitest';
import { relativeTime } from '../src/lib/relative-time';

const timestamp = '2026-12-11T00:00:00Z';
const start = Date.parse(timestamp);

it('shows elapsed seconds until one full minute and never rounds up', () => {
  expect(relativeTime(timestamp, start - 500)).toBe('0s ago');
  expect(relativeTime(timestamp, start + 59_999)).toBe('59s ago');
  expect(relativeTime(timestamp, start + 60_000)).toBe('1m ago');
  expect(relativeTime(timestamp, start + 119_999)).toBe('1m ago');
  expect(relativeTime(timestamp, start + 3_600_000)).toBe('1h ago');
});

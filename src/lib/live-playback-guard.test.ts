import { describe, expect, it } from 'vitest';
import { LivePlaybackGuard } from './live-playback-guard';

const sample = (time = 0, overrides = {}) => ({ time, paused: false, hidden: false, blocked: false, ...overrides });

describe('live playback watchdog', () => {
  it('fails initial loading after eight active seconds', () => {
    const guard = new LivePlaybackGuard(0);
    expect(guard.tick(sample(), 7999)).toBe(null);
    expect(guard.tick(sample(), 8000)).toBe('fail');
    expect(guard.tick(sample(), 16000)).toBe(null);
  });
  it('allows the existing longer startup budget for custom streams', () => {
    const guard = new LivePlaybackGuard(0, 15000);
    expect(guard.tick(sample(), 8000)).toBe(null);
    expect(guard.tick(sample(), 15000)).toBe('fail');
  });
  it('recovers a stalled stream once and then fails if it still does not progress', () => {
    const guard = new LivePlaybackGuard(0);
    guard.tick(sample(2), 1000);
    expect(guard.tick(sample(2), 9000)).toBe('recover');
    expect(guard.tick(sample(2), 17000)).toBe('fail');
  });
  it('accepts recovery progress but cannot retry forever', () => {
    const guard = new LivePlaybackGuard(0);
    guard.tick(sample(2), 1000);
    expect(guard.tick(sample(2), 9000)).toBe('recover');
    expect(guard.tick(sample(3), 10000)).toBe(null);
    expect(guard.tick(sample(3), 18000)).toBe('fail');
  });
  it.each(['paused', 'hidden', 'blocked'] as const)('suspends failure detection while %s', (key) => {
    const guard = new LivePlaybackGuard(0);
    expect(guard.tick(sample(0, { [key]: true }), 20000)).toBe(null);
    expect(guard.tick(sample(), 20001)).toBe(null);
    expect(guard.tick(sample(), 28000)).toBe('fail');
  });
  it('does not count a seek backward or normal advancing video as a stall', () => {
    const guard = new LivePlaybackGuard(0);
    guard.tick(sample(50), 1000);
    expect(guard.tick(sample(3), 8000)).toBe(null);
    expect(guard.tick(sample(10), 15000)).toBe(null);
  });
});

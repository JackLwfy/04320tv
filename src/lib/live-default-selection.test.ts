import { describe, expect, it } from 'vitest';
import { nextDefaultChannel } from './live-default-selection';

describe('default live selection', () => {
  const pool = ['lanzhou', 'guangzhou', 'baicheng'];
  it('tries the configured Chinese pool in order without cycling', () => {
    expect(nextDefaultChannel(true, pool, new Set())).toBe('lanzhou');
    expect(nextDefaultChannel(true, pool, new Set(['lanzhou']))).toBe('guangzhou');
    expect(nextDefaultChannel(true, pool, new Set(pool))).toBeUndefined();
  });
  it('never changes a manually selected or shared channel', () => {
    expect(nextDefaultChannel(false, pool, new Set(['lanzhou']))).toBeUndefined();
  });
  it('does not invent a fallback when no curated source is enabled', () => {
    expect(nextDefaultChannel(true, [], new Set())).toBeUndefined();
  });
});

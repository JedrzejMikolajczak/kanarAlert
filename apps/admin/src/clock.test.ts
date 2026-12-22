import { describe, expect, it } from 'vitest';
import {
  createAdminClock,
  formatRemainingTime,
  formatWarsawCompact,
  formatWarsawFull,
  formatWarsawTime,
} from './clock';

describe('admin clock and Warsaw formatting', () => {
  it('synchronizes offset from serverTime and advances with local time', () => {
    let localNow = Date.parse('2026-12-22T20:00:00.000Z');
    const clock = createAdminClock(() => localNow);

    expect(clock.isSynced()).toBe(false);
    expect(clock.nowMs()).toBe(localNow);

    const synced = clock.syncServerTime('2026-12-16T15:30:00+01:00');
    expect(synced).toBe(true);
    expect(clock.isSynced()).toBe(true);
    expect(clock.nowMs()).toBe(Date.parse('2026-12-16T14:30:00.000Z'));

    localNow += 90_000;
    expect(clock.nowMs()).toBe(Date.parse('2026-12-16T14:31:30.000Z'));

    clock.reset();
    expect(clock.isSynced()).toBe(false);
    expect(clock.nowMs()).toBe(localNow);
  });

  it('rejects invalid serverTime ISO string without changing offset', () => {
    const localNow = Date.parse('2026-12-22T20:00:00.000Z');
    const clock = createAdminClock(() => localNow);
    expect(clock.syncServerTime('not-a-date')).toBe(false);
    expect(clock.isSynced()).toBe(false);
    expect(clock.getOffsetMs()).toBe(0);
  });

  it('formats times in Europe/Warsaw regardless of UTC input offset', () => {
    // Winter time (CET, UTC+1)
    expect(formatWarsawTime('2026-12-16T14:35:00.000Z')).toBe('15:35');
    // Summer time (CEST, UTC+2)
    expect(formatWarsawTime('2026-07-16T14:35:00.000Z')).toBe('16:35');
    expect(formatWarsawTime('invalid')).toBe('—');
  });

  it('formats compact timestamp as HH:mm on same Warsaw day and dd.MM HH:mm on another day', () => {
    const refNowMs = Date.parse('2026-12-16T15:30:00+01:00');
    expect(formatWarsawCompact('2026-12-16T15:45:00+01:00', refNowMs)).toBe('15:45');
    expect(formatWarsawCompact('2026-12-15T23:50:00+01:00', refNowMs)).toBe('15.12, 23:50');
    expect(formatWarsawFull('2026-12-16T15:30:05+01:00')).toBe('16.12.2026, 15:30:05');
  });

  it('formats remaining time relative to server-synced nowMs', () => {
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    expect(formatRemainingTime('2026-12-16T15:50:00+01:00', nowMs)).toBe('za 20 min');
    expect(formatRemainingTime('2026-12-16T15:30:20+01:00', nowMs)).toBe('za < 1 min');
    expect(formatRemainingTime('2026-12-16T15:30:00+01:00', nowMs)).toBe('wygasło');
    expect(formatRemainingTime('2026-12-16T15:10:00+01:00', nowMs)).toBe('wygasło');
  });
});

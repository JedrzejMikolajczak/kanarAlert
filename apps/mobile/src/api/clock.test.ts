import { describe, expect, it } from 'vitest';
import { createClock } from './clock';

describe('createClock', () => {
  it('zaczyna z przesunięciem 0 przed synchronizacją z serwerem', () => {
    let localNow = Date.parse('2026-12-22T12:00:00+01:00');
    const clock = createClock(() => localNow);

    expect(clock.isSynced()).toBe(false);
    expect(clock.getOffsetMs()).toBe(0);
    expect(clock.nowMs()).toBe(localNow);

    localNow += 30_000;
    expect(clock.nowMs()).toBe(localNow);
  });

  it('liczy przesunięcie z serverTime i przesuwa się wraz z zegarem lokalnym', () => {
    let localNow = Date.parse('2026-12-22T12:00:00+01:00');
    const clock = createClock(() => localNow);

    const ok = clock.syncServerTime('2026-12-16T15:30:00+01:00');
    expect(ok).toBe(true);
    expect(clock.isSynced()).toBe(true);
    expect(clock.nowMs()).toBe(Date.parse('2026-12-16T15:30:00+01:00'));

    // Po 3 minutach lokalnych zegar demo też idzie naprzód o 3 minuty
    localNow += 3 * 60_000;
    expect(clock.nowMs()).toBe(Date.parse('2026-12-16T15:33:00+01:00'));
    expect(clock.formatRelativeMinutes('2026-12-16T15:36:00+01:00')).toBe('za 3 min');
    expect(clock.formatRelativeMinutes('2026-12-16T15:33:00+01:00')).toBe('teraz');
    expect(clock.formatRelativeMinutes('2026-12-16T15:31:00+01:00')).toBe('2 min temu');
  });

  it('ponownie synchronizuje zegar, gdy serwer demo się zrestartuje i cofnie czas', () => {
    let localNow = Date.parse('2026-12-22T12:00:00+01:00');
    const clock = createClock(() => localNow);

    clock.syncServerTime('2026-12-16T15:30:00+01:00');
    localNow += 10 * 60_000;
    expect(clock.nowMs()).toBe(Date.parse('2026-12-16T15:40:00+01:00'));

    // Serwer wrócił po restarcie do DEMO_NOW = 15:30
    clock.syncServerTime('2026-12-16T15:30:00+01:00');
    expect(clock.nowMs()).toBe(Date.parse('2026-12-16T15:30:00+01:00'));
  });

  it('ignoruje nieprawidłowy format daty bez psucia aktualnego przesunięcia', () => {
    const localNow = Date.parse('2026-12-22T12:00:00+01:00');
    const clock = createClock(() => localNow);

    clock.syncServerTime('2026-12-16T15:30:00+01:00');
    const previousOffset = clock.getOffsetMs();

    expect(clock.syncServerTime('nieprawidłowa-data')).toBe(false);
    expect(clock.getOffsetMs()).toBe(previousOffset);
  });
});

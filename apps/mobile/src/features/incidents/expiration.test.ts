import { DEMO_NOW, MOBILE_TEXTS } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { createClock } from '../../api/clock';
import {
  formatExpirationLabel,
  getIncidentStatusNotice,
  getRemainingSeconds,
  isIncidentExpiredAt,
} from './expiration';

describe('expiration (z appClock)', () => {
  it('liczy czas do wygaśnięcia z przesunięcia zegara serwera i nie pokazuje liczb ujemnych', () => {
    let localNow = 1_000_000;
    const clock = createClock(() => localNow);
    clock.syncServerTime(DEMO_NOW); // 2026-12-16T15:30:00+01:00

    const expiresAt = '2026-12-16T15:44:00+01:00'; // +14 min
    expect(getRemainingSeconds(expiresAt, clock.nowMs())).toBe(14 * 60);
    expect(formatExpirationLabel(expiresAt, clock.nowMs())).toBe('Wygasa za 14 min');

    // Przesuwamy czas o 13 min 30 s -> zostało 30 s
    localNow += 13 * 60_000 + 30_000;
    expect(getRemainingSeconds(expiresAt, clock.nowMs())).toBe(30);
    expect(formatExpirationLabel(expiresAt, clock.nowMs())).toBe(
      MOBILE_TEXTS.map.expiresUnderMinute,
    );

    // Dokładnie w expiresAt -> Wygasło (0 s, nie ujemne)
    localNow += 30_000;
    expect(getRemainingSeconds(expiresAt, clock.nowMs())).toBe(0);
    expect(formatExpirationLabel(expiresAt, clock.nowMs())).toBe(MOBILE_TEXTS.map.expiredLabel);
    expect(isIncidentExpiredAt({ status: 'active', expiresAt }, clock.nowMs())).toBe(true);

    // 5 minut po czasie -> nadal 0 s i „Wygasło”, bez minusa
    localNow += 5 * 60_000;
    expect(getRemainingSeconds(expiresAt, clock.nowMs())).toBe(0);
    expect(formatExpirationLabel(expiresAt, clock.nowMs())).toBe(MOBILE_TEXTS.map.expiredLabel);
  });

  it('zwraca komunikaty dla nieaktywnych statusów zgłoszenia', () => {
    const nowMs = Date.parse(DEMO_NOW);
    const future = '2026-12-16T16:00:00+01:00';
    const past = '2026-12-16T15:00:00+01:00';

    expect(getIncidentStatusNotice({ status: 'active', expiresAt: future }, nowMs)).toBeNull();
    expect(getIncidentStatusNotice({ status: 'active', expiresAt: past }, nowMs)).toBe(
      MOBILE_TEXTS.map.statusExpired,
    );
    expect(getIncidentStatusNotice({ status: 'expired', expiresAt: future }, nowMs)).toBe(
      MOBILE_TEXTS.map.statusExpired,
    );
    expect(getIncidentStatusNotice({ status: 'rejected', expiresAt: future }, nowMs)).toBe(
      MOBILE_TEXTS.map.statusRejected,
    );
    expect(getIncidentStatusNotice({ status: 'removed', expiresAt: future }, nowMs)).toBe(
      MOBILE_TEXTS.map.statusRemoved,
    );
    expect(getIncidentStatusNotice({ status: 'withdrawn', expiresAt: future }, nowMs)).toBe(
      MOBILE_TEXTS.map.statusWithdrawn,
    );
  });
});

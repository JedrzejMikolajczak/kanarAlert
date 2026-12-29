import { describe, expect, it } from 'vitest';
import { createManualClock } from '../clock';
import { openDatabase, runMigrations } from '../db';
import {
  computeLiveTripMatchStats,
  createLiveDelayService,
  encodeTripUpdatesFeed,
  formatLiveMatchMessage,
  formatLiveMatchWarning,
  formatScheduleExpiredWarning,
  isScheduleExpired,
  loadGtfsTripIdSet,
} from './index';

describe('matchStats (tryb live GTFS-RT)', () => {
  it('liczy dopasowanie kursów i daje ostrzeżenie dokładnie poniżej 80%', () => {
    const gtfs = new Set(Array.from({ length: 100 }, (_, i) => `trip_${i}`));

    // 100% — brak ostrzeżenia
    const full = computeLiveTripMatchStats(
      Array.from({ length: 100 }, (_, i) => `trip_${i}`),
      gtfs,
    );
    expect(full).toEqual({
      matched: 100,
      total: 100,
      ratio: 1,
      percent: 100,
      lowMatchWarning: false,
    });
    expect(formatLiveMatchMessage(full)).toContain('100/100');

    // Dokładnie 80% — brak ostrzeżenia
    const exact80 = computeLiveTripMatchStats(
      [
        ...Array.from({ length: 80 }, (_, i) => `trip_${i}`),
        ...Array.from({ length: 20 }, (_, i) => `missing_${i}`),
      ],
      gtfs,
    );
    expect(exact80.percent).toBe(80);
    expect(exact80.lowMatchWarning).toBe(false);

    // 79% — ostrzeżenie
    const below80 = computeLiveTripMatchStats(
      [
        ...Array.from({ length: 79 }, (_, i) => `trip_${i}`),
        ...Array.from({ length: 21 }, (_, i) => `missing_${i}`),
      ],
      gtfs,
    );
    expect(below80.percent).toBe(79);
    expect(below80.lowMatchWarning).toBe(true);
    expect(formatLiveMatchWarning(below80)).toContain('79/100');
    expect(formatLiveMatchWarning(below80)).toContain('80%');

    // Pusta lista — brak fałszywego ostrzeżenia
    const empty = computeLiveTripMatchStats([], gtfs);
    expect(empty.total).toBe(0);
    expect(empty.lowMatchWarning).toBe(false);

    // Duplikaty są zliczane raz
    const dedup = computeLiveTripMatchStats(['trip_0', 'trip_0', 'missing_1'], gtfs);
    expect(dedup.matched).toBe(1);
    expect(dedup.total).toBe(2);
    expect(dedup.lowMatchWarning).toBe(true);
  });

  it('sprawdza wygaśnięcie ważności rozkładu po dacie w Warszawie (23:59 vs 00:01)', () => {
    // 2026-12-29 23:59:00+01:00 === 2026-12-29T22:59:00Z
    expect(isScheduleExpired('2026-12-29', Date.parse('2026-12-29T22:59:00Z'))).toBe(false);

    // 2026-12-30 00:01:00+01:00 === 2026-12-29T23:01:00Z (w UTC nadal 29.12, w Warszawie już 30.12!)
    expect(isScheduleExpired('2026-12-29', Date.parse('2026-12-29T23:01:00Z'))).toBe(true);
    expect(formatScheduleExpiredWarning('2026-12-29')).toContain('2026-12-29');
    expect(formatScheduleExpiredWarning('2026-12-29')).toContain('--live');
  });

  it('wczytuje zbiór trip_id z bazy i odczytuje getTripIds() ze snapshotu live', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    try {
      db.prepare(
        `INSERT INTO gtfs_trips (trip_id, route_id, service_id, trip_headsign)
         VALUES ('T1', 'R1', 'S1', 'A'), ('T2', 'R1', 'S1', 'B')`,
      ).run();

      const gtfsSet = loadGtfsTripIdSet(db);
      expect(gtfsSet.has('T1')).toBe(true);
      expect(gtfsSet.has('T2')).toBe(true);
      expect(gtfsSet.size).toBe(2);

      const nowMs = Date.parse('2026-12-29T12:00:00+01:00');
      const pb = encodeTripUpdatesFeed({
        timestampS: Math.floor(nowMs / 1000),
        tripUpdates: [
          { tripId: 'T1', stopTimeUpdates: [{ stopSequence: 2, arrivalDelayS: 60 }] },
          { tripId: 'T_UNKNOWN', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 120 }] },
        ],
      });

      const fakeFetch: typeof fetch = async () =>
        new Response(Buffer.from(pb), {
          status: 200,
          headers: { 'content-type': 'application/x-protobuf' },
        });

      const service = createLiveDelayService({
        url: 'http://localhost.invalid/trip_updates.pb',
        realClock: createManualClock(nowMs),
        fetchImpl: fakeFetch,
      });

      expect(await service.refreshOnce()).toBe(true);
      const snapshot = service.getSnapshot();
      const stats = computeLiveTripMatchStats(snapshot.getTripIds?.() ?? [], gtfsSet);
      expect(stats.matched).toBe(1);
      expect(stats.total).toBe(2);
      expect(stats.lowMatchWarning).toBe(true);
    } finally {
      db.close();
    }
  });
});

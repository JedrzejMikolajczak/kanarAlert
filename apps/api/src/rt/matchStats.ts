import type Database from 'better-sqlite3';
import { formatGtfsDateToIso, toWarsawGtfsDate } from '../gtfs/importHelpers';

export const LIVE_MATCH_WARN_THRESHOLD = 0.8;

export interface LiveTripMatchStats {
  readonly matched: number;
  readonly total: number;
  readonly ratio: number;
  readonly percent: number;
  readonly lowMatchWarning: boolean;
}

/**
 * Oblicza, ile kursów (`trip_id`) obecnych w danych na żywo GTFS-RT
 * pasuje do zaimportowanego rozkładu GTFS.
 * Jeśli dopasowanie jest mniejsze niż `threshold` (domyślnie 80%) przy `total > 0`,
 * ustawia flagę ostrzeżenia `lowMatchWarning`.
 */
export function computeLiveTripMatchStats(
  rtTripIds: Iterable<string>,
  gtfsTripIds: ReadonlySet<string>,
  threshold: number = LIVE_MATCH_WARN_THRESHOLD,
): LiveTripMatchStats {
  const uniqueRtTrips = new Set<string>();
  for (const tripId of rtTripIds) {
    uniqueRtTrips.add(tripId);
  }

  const total = uniqueRtTrips.size;
  if (total === 0) {
    return {
      matched: 0,
      total: 0,
      ratio: 1,
      percent: 0,
      lowMatchWarning: false,
    };
  }

  let matched = 0;
  for (const tripId of uniqueRtTrips) {
    if (gtfsTripIds.has(tripId)) {
      matched += 1;
    }
  }

  const ratio = matched / total;
  const percent = Math.round(ratio * 100);
  const lowMatchWarning = ratio < threshold;

  return {
    matched,
    total,
    ratio,
    percent,
    lowMatchWarning,
  };
}

/**
 * Wczytuje zbiór wszystkich `trip_id` z tabeli `gtfs_trips` do szybkiego sprawdzania dopasowania RT.
 */
export function loadGtfsTripIdSet(db: Database.Database): Set<string> {
  const tableExists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gtfs_trips'")
    .get();
  if (!tableExists) {
    return new Set();
  }

  const rows = db.prepare('SELECT trip_id FROM gtfs_trips').all() as Array<{ trip_id: string }>;
  const set = new Set<string>();
  for (const row of rows) {
    set.add(row.trip_id);
  }
  return set;
}

/**
 * Sprawdza, czy rozkład GTFS (ważny do `validToIso` włącznie) stracił ważność
 * względem bieżącej daty w strefie Europe/Warsaw.
 */
export function isScheduleExpired(validToIso: string, nowMs: number): boolean {
  const todayIso = formatGtfsDateToIso(toWarsawGtfsDate(nowMs));
  return todayIso > validToIso;
}

export function formatLiveMatchMessage(stats: LiveTripMatchStats): string {
  if (stats.total === 0) {
    return 'Kursy na żywo pasujące do rozkładu: 0/0 (brak aktywnych kursów w feedzie ZTM).';
  }
  return `Kursy na żywo pasujące do rozkładu: ${stats.matched}/${stats.total} (${stats.percent}%).`;
}

export function formatLiveMatchWarning(stats: LiveTripMatchStats): string {
  return (
    `Ostrzeżenie: tylko ${stats.matched}/${stats.total} (${stats.percent}%, poniżej 80%) ` +
    'kursów na żywo pasuje do zaimportowanego rozkładu GTFS. ' +
    'Rozkład może być nieaktualny — uruchom ponownie "npm run demo -- --live", aby pobrać nowsze archiwum ZTM.'
  );
}

export function formatScheduleExpiredWarning(validToIso: string): string {
  return (
    `Uwaga: zaimportowany rozkład GTFS był ważny do ${validToIso} i stracił ważność. ` +
    'Uruchom ponownie "npm run demo -- --live", aby pobrać aktualny rozkład ZTM (serwer nadal działa).'
  );
}

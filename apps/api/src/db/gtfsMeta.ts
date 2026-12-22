import { formatZtmAttribution, type GtfsMeta, type LatLon } from '@kanaralert/shared';
import type Database from 'better-sqlite3';

/**
 * Współrzędne ronda Kaponiera — średnia arytmetyczna 10 słupków „Rondo Kaponiera”
 * z archiwum data/gtfs/20261215_20261223.zip (stops.txt).
 */
export const DEMO_LOCATION: LatLon = {
  lat: 52.407734,
  lon: 16.91267,
};

/**
 * Bezpieczne metadane zastępcze zwracane przed pierwszym importem GTFS,
 * aby GET /v1/config nigdy nie zwracał 500 i pozostawał zgodny z ConfigResponseSchema.
 */
export const FALLBACK_GTFS_META: GtfsMeta = {
  validFrom: '2026-12-15',
  validTo: '2026-12-23',
  updatedAt: '2026-12-14T09:19:12+01:00',
  attribution: formatZtmAttribution('14.12.2026'),
};

interface GtfsMetaRow {
  valid_from: string;
  valid_to: string;
  updated_at: string;
  attribution: string;
}

/**
 * Odczytuje metadane zaimportowanego rozkładu GTFS z tabeli `gtfs_meta`.
 * Jeśli baza nie ma jeszcze tabeli `gtfs_meta` lub nie wykonano pierwszego importu,
 * zwraca bezpieczny fallback (`FALLBACK_GTFS_META`).
 */
export function getGtfsMeta(db?: Database.Database): GtfsMeta {
  if (!db) {
    return FALLBACK_GTFS_META;
  }

  const tableExists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gtfs_meta'")
    .get();
  if (!tableExists) {
    return FALLBACK_GTFS_META;
  }

  const row = db
    .prepare('SELECT valid_from, valid_to, updated_at, attribution FROM gtfs_meta WHERE id = 1')
    .get() as GtfsMetaRow | undefined;

  if (!row) {
    return FALLBACK_GTFS_META;
  }

  return {
    validFrom: row.valid_from,
    validTo: row.valid_to,
    updatedAt: row.updated_at,
    attribution: row.attribution,
  };
}

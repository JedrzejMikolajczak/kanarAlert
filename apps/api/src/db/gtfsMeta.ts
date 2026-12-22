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
 * Tymczasowy odczyt metadanych GTFS przed zadaniem T05 (import GTFS do bazy).
 * Źródła:
 * - validFrom / validTo: feed_start_date="20261215", feed_end_date="20261223" z docs/gtfs-notatki.md
 * - updatedAt: znacznik czasu najnowszego pliku w archiwum data/gtfs/20261215_20261223.zip
 *   (stop_times.txt: 2026-12-14 10:19 czasu lokalnego ZTM Poznań, Europe/Warsaw).
 *
 * W T05 tę funkcję należy podmienić na odczyt z tabel gtfs_* w przekazanej bazie `db`.
 */
export function getGtfsMeta(_db?: Database.Database): GtfsMeta {
  void _db;
  return {
    validFrom: '2026-12-15',
    validTo: '2026-12-23',
    updatedAt: '2026-12-14T10:19:00+01:00',
    attribution: formatZtmAttribution('14.12.2026'),
  };
}

import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { formatZtmAttribution } from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import yauzl from 'yauzl';
import { buildColumnIndex, getField, parseCsvStream } from './importCsv';
import {
  formatDosDateTimeInWarsaw,
  formatGtfsDateToIso,
  groupStops,
  parseGtfsTimeToSeconds,
  warsawWallTimeToEpochMs,
  type RawStopInput,
} from './importHelpers';

export {
  formatDosDateTimeInWarsaw,
  formatGtfsDateToIso,
  getActiveServiceIds,
  groupStops,
  gtfsTimeToEpochMs,
  normalizeStopName,
  parseGtfsTimeToSeconds,
  serviceDayOriginUtcMs,
  toWarsawGtfsDate,
} from './importHelpers';

export interface GtfsImportCounts {
  agency: number;
  calendar: number;
  calendarDates: number;
  feedInfo: number;
  routes: number;
  shapes: number;
  stops: number;
  stopGroups: number;
  stopGroupLines: number;
  stopTimes: number;
  trips: number;
  transfers: number;
}

export interface GtfsImportSummary {
  counts: GtfsImportCounts;
  validFrom: string;
  validTo: string;
  updatedAt: string;
  attribution: string;
}

const REQUIRED_FILES = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'] as const;

const GTFS_INDEX_DROP_SQL = `
  DROP INDEX IF EXISTS idx_gtfs_calendar_dates_date;
  DROP INDEX IF EXISTS idx_gtfs_stop_groups_name_norm;
  DROP INDEX IF EXISTS idx_gtfs_stops_group;
  DROP INDEX IF EXISTS idx_gtfs_stops_name;
  DROP INDEX IF EXISTS idx_gtfs_trips_service;
  DROP INDEX IF EXISTS idx_gtfs_trips_route;
  DROP INDEX IF EXISTS idx_gtfs_trips_shape;
  DROP INDEX IF EXISTS idx_gtfs_stop_times_trip_seq;
  DROP INDEX IF EXISTS idx_gtfs_stop_times_stop_dep;
  DROP INDEX IF EXISTS idx_gtfs_shapes_id_seq;
`;

const GTFS_INDEX_CREATE_SQL = `
  CREATE INDEX idx_gtfs_calendar_dates_date ON gtfs_calendar_dates(date);
  CREATE INDEX idx_gtfs_stop_groups_name_norm ON gtfs_stop_groups(name_normalized);
  CREATE INDEX idx_gtfs_stops_group ON gtfs_stops(group_id);
  CREATE INDEX idx_gtfs_stops_name ON gtfs_stops(stop_name);
  CREATE INDEX idx_gtfs_trips_service ON gtfs_trips(service_id);
  CREATE INDEX idx_gtfs_trips_route ON gtfs_trips(route_id);
  CREATE INDEX idx_gtfs_trips_shape ON gtfs_trips(shape_id);
  CREATE UNIQUE INDEX idx_gtfs_stop_times_trip_seq ON gtfs_stop_times(trip_id, stop_sequence);
  CREATE INDEX idx_gtfs_stop_times_stop_dep ON gtfs_stop_times(stop_id, departure_time_s);
  CREATE INDEX idx_gtfs_shapes_id_seq ON gtfs_shapes(shape_id, shape_pt_sequence);
`;

const GTFS_CLEAR_TABLES_SQL = `
  DELETE FROM gtfs_meta;
  DELETE FROM gtfs_feed_info;
  DELETE FROM gtfs_agency;
  DELETE FROM gtfs_calendar;
  DELETE FROM gtfs_calendar_dates;
  DELETE FROM gtfs_routes;
  DELETE FROM gtfs_stop_group_lines;
  DELETE FROM gtfs_stop_groups;
  DELETE FROM gtfs_stops;
  DELETE FROM gtfs_trips;
  DELETE FROM gtfs_stop_times;
  DELETE FROM gtfs_shapes;
  DELETE FROM gtfs_transfers;
`;

function openZip(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (err, zipfile) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(zipfile);
    });
  });
}

function readAllZipEntries(zipfile: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>();

    zipfile.on('error', (err) => reject(err));
    zipfile.on('end', () => resolve(entries));
    zipfile.on('entry', (entry: yauzl.Entry) => {
      if (!entry.fileName.endsWith('/')) {
        const baseName = path.posix.basename(entry.fileName);
        if (!entries.has(baseName)) {
          entries.set(baseName, entry);
        }
      }
      zipfile.readEntry();
    });

    zipfile.readEntry();
  });
}

function openEntryStream(zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(stream);
    });
  });
}

function parseRequiredInt(raw: string, fieldName: string, fileName: string, row: number): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(`Brak wymaganej wartości "${fieldName}" w ${fileName} (wiersz ${row}).`);
  }
  const value = Number(trimmed);
  if (!Number.isInteger(value)) {
    throw new Error(
      `Nieprawidłowa liczba całkowita "${raw}" w polu "${fieldName}" (${fileName}, wiersz ${row}).`,
    );
  }
  return value;
}

function parseOptionalInt(
  raw: string,
  fieldName: string,
  fileName: string,
  row: number,
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isInteger(value)) {
    throw new Error(
      `Nieprawidłowa liczba całkowita "${raw}" w polu "${fieldName}" (${fileName}, wiersz ${row}).`,
    );
  }
  return value;
}

function parseDefaultZeroInt(
  raw: string,
  fieldName: string,
  fileName: string,
  row: number,
): number {
  const parsed = parseOptionalInt(raw, fieldName, fileName, row);
  return parsed ?? 0;
}

function parseRequiredFloat(raw: string, fieldName: string, fileName: string, row: number): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(`Brak wymaganej wartości "${fieldName}" w ${fileName} (wiersz ${row}).`);
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    throw new Error(
      `Nieprawidłowa liczba "${raw}" w polu "${fieldName}" (${fileName}, wiersz ${row}).`,
    );
  }
  return value;
}

function parseOptionalFloat(
  raw: string,
  fieldName: string,
  fileName: string,
  row: number,
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    throw new Error(
      `Nieprawidłowa liczba "${raw}" w polu "${fieldName}" (${fileName}, wiersz ${row}).`,
    );
  }
  return value;
}

function emptyToNull(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function compareDosTimestamp(
  a: { dosDate: number; dosTime: number },
  b: { dosDate: number; dosTime: number },
): number {
  if (a.dosDate !== b.dosDate) {
    return a.dosDate - b.dosDate;
  }
  return a.dosTime - b.dosTime;
}

function extractArchiveTimestamp(entries: Map<string, yauzl.Entry>): {
  iso: string;
  ddMmYyyy: string;
} | null {
  let latest: { dosDate: number; dosTime: number } | null = null;
  for (const [name, entry] of entries) {
    if (!name.endsWith('.txt')) {
      continue;
    }
    if (entry.lastModFileDate === 0 && entry.lastModFileTime === 0) {
      continue;
    }
    const current = { dosDate: entry.lastModFileDate, dosTime: entry.lastModFileTime };
    if (!latest || compareDosTimestamp(current, latest) > 0) {
      latest = current;
    }
  }
  if (!latest) {
    return null;
  }
  return formatDosDateTimeInWarsaw(latest.dosDate, latest.dosTime);
}

function fallbackTimestampFromIsoDate(isoDate: string): { iso: string; ddMmYyyy: string } {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const day = Number(isoDate.slice(8, 10));
  const utcMs = warsawWallTimeToEpochMs(year, month, day, 0, 0, 0);
  // Wyznaczamy przesunięcie (CET/CEST)
  const wallAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  const offsetMin = Math.round((wallAsUtc - utcMs) / 60_000);
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const offH = String(Math.floor(abs / 60)).padStart(2, '0');
  const offM = String(abs % 60).padStart(2, '0');
  return {
    iso: `${isoDate}T00:00:00${sign}${offH}:${offM}`,
    ddMmYyyy: `${isoDate.slice(8, 10)}.${isoDate.slice(5, 7)}.${isoDate.slice(0, 4)}`,
  };
}

/**
 * Strumieniowy import archiwum GTFS (ZIP) do tabel `gtfs_*` w jednej jawnej transakcji SQLite.
 * Nie dotyka tabel aplikacji (`users`, `incidents`, `votes`).
 * W przypadku dowolnego błędu wykonuje ROLLBACK i pozostawia poprzednie dane nietknięte.
 */
export async function importGtfsFromZip(
  db: Database.Database,
  zipPath: string,
): Promise<GtfsImportSummary> {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`Nie znaleziono archiwum GTFS: ${zipPath}`);
  }

  const zipfile = await openZip(zipPath);

  try {
    const entries = await readAllZipEntries(zipfile);

    const missingRequired = REQUIRED_FILES.filter((file) => !entries.has(file));
    if (missingRequired.length > 0) {
      throw new Error(
        `Archiwum GTFS nie zawiera wymaganych plików: ${missingRequired.join(', ')}.`,
      );
    }

    if (!entries.has('calendar.txt') && !entries.has('calendar_dates.txt')) {
      throw new Error(
        'Archiwum GTFS musi zawierać co najmniej jeden z plików: calendar.txt lub calendar_dates.txt.',
      );
    }

    const counts: GtfsImportCounts = {
      agency: 0,
      calendar: 0,
      calendarDates: 0,
      feedInfo: 0,
      routes: 0,
      shapes: 0,
      stops: 0,
      stopGroups: 0,
      stopGroupLines: 0,
      stopTimes: 0,
      trips: 0,
      transfers: 0,
    };

    let feedStartDate: string | null = null;
    let feedEndDate: string | null = null;
    let feedPublisherName: string | null = null;
    let minCalendarDate: string | null = null;
    let maxCalendarDate: string | null = null;

    const updateDateRange = (dateStr: string): void => {
      if (dateStr.length === 0) {
        return;
      }
      if (!minCalendarDate || dateStr < minCalendarDate) {
        minCalendarDate = dateStr;
      }
      if (!maxCalendarDate || dateStr > maxCalendarDate) {
        maxCalendarDate = dateStr;
      }
    };

    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(GTFS_INDEX_DROP_SQL);
      db.exec(GTFS_CLEAR_TABLES_SQL);

      // 1. feed_info.txt (opcjonalny)
      const feedInfoEntry = entries.get('feed_info.txt');
      if (feedInfoEntry) {
        const insertFeedInfo = db.prepare(`
          INSERT INTO gtfs_feed_info (
            feed_publisher_name, feed_publisher_url, feed_lang, feed_start_date, feed_end_date
          ) VALUES (?, ?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, feedInfoEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              ['feed_publisher_name', 'feed_publisher_url', 'feed_lang'],
              'feed_info.txt',
            );
            return;
          }
          const publisher = getField(fields, colIndex!, 'feed_publisher_name').trim();
          const url = getField(fields, colIndex!, 'feed_publisher_url').trim();
          const lang = getField(fields, colIndex!, 'feed_lang').trim();
          const startDate = emptyToNull(getField(fields, colIndex!, 'feed_start_date'));
          const endDate = emptyToNull(getField(fields, colIndex!, 'feed_end_date'));
          insertFeedInfo.run(publisher, url, lang, startDate, endDate);
          counts.feedInfo += 1;
          if (!feedPublisherName && publisher.length > 0) {
            feedPublisherName = publisher;
          }
          if (!feedStartDate && startDate) {
            feedStartDate = startDate;
          }
          if (!feedEndDate && endDate) {
            feedEndDate = endDate;
          }
        });
      }

      // 2. agency.txt (opcjonalny)
      const agencyEntry = entries.get('agency.txt');
      if (agencyEntry) {
        const insertAgency = db.prepare(`
          INSERT INTO gtfs_agency (
            agency_id, agency_name, agency_url, agency_timezone, agency_phone, agency_lang
          ) VALUES (?, ?, ?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, agencyEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              ['agency_name', 'agency_url', 'agency_timezone'],
              'agency.txt',
            );
            return;
          }
          const agencyId = getField(fields, colIndex!, 'agency_id').trim() || `agency_${rowNumber}`;
          const agencyName = getField(fields, colIndex!, 'agency_name').trim();
          const agencyUrl = getField(fields, colIndex!, 'agency_url').trim();
          const agencyTimezone = getField(fields, colIndex!, 'agency_timezone').trim();
          const agencyPhone = emptyToNull(getField(fields, colIndex!, 'agency_phone'));
          const agencyLang = emptyToNull(getField(fields, colIndex!, 'agency_lang'));
          insertAgency.run(
            agencyId,
            agencyName,
            agencyUrl,
            agencyTimezone,
            agencyPhone,
            agencyLang,
          );
          counts.agency += 1;
        });
      }

      // 3. calendar.txt (opcjonalny, jeśli jest calendar_dates.txt)
      const calendarEntry = entries.get('calendar.txt');
      if (calendarEntry) {
        const insertCalendar = db.prepare(`
          INSERT INTO gtfs_calendar (
            service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday,
            start_date, end_date
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, calendarEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              [
                'service_id',
                'monday',
                'tuesday',
                'wednesday',
                'thursday',
                'friday',
                'saturday',
                'sunday',
                'start_date',
                'end_date',
              ],
              'calendar.txt',
            );
            return;
          }
          const serviceId = getField(fields, colIndex!, 'service_id').trim();
          const monday = parseRequiredInt(
            getField(fields, colIndex!, 'monday'),
            'monday',
            'calendar.txt',
            rowNumber,
          );
          const tuesday = parseRequiredInt(
            getField(fields, colIndex!, 'tuesday'),
            'tuesday',
            'calendar.txt',
            rowNumber,
          );
          const wednesday = parseRequiredInt(
            getField(fields, colIndex!, 'wednesday'),
            'wednesday',
            'calendar.txt',
            rowNumber,
          );
          const thursday = parseRequiredInt(
            getField(fields, colIndex!, 'thursday'),
            'thursday',
            'calendar.txt',
            rowNumber,
          );
          const friday = parseRequiredInt(
            getField(fields, colIndex!, 'friday'),
            'friday',
            'calendar.txt',
            rowNumber,
          );
          const saturday = parseRequiredInt(
            getField(fields, colIndex!, 'saturday'),
            'saturday',
            'calendar.txt',
            rowNumber,
          );
          const sunday = parseRequiredInt(
            getField(fields, colIndex!, 'sunday'),
            'sunday',
            'calendar.txt',
            rowNumber,
          );
          const startDate = getField(fields, colIndex!, 'start_date').trim();
          const endDate = getField(fields, colIndex!, 'end_date').trim();
          // Walidujemy format daty YYYYMMDD
          formatGtfsDateToIso(startDate);
          formatGtfsDateToIso(endDate);
          updateDateRange(startDate);
          updateDateRange(endDate);
          insertCalendar.run(
            serviceId,
            monday,
            tuesday,
            wednesday,
            thursday,
            friday,
            saturday,
            sunday,
            startDate,
            endDate,
          );
          counts.calendar += 1;
        });
      }

      // 4. calendar_dates.txt (opcjonalny, jeśli jest calendar.txt)
      const calendarDatesEntry = entries.get('calendar_dates.txt');
      if (calendarDatesEntry) {
        const insertCalendarDate = db.prepare(`
          INSERT INTO gtfs_calendar_dates (service_id, date, exception_type)
          VALUES (?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, calendarDatesEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              ['service_id', 'date', 'exception_type'],
              'calendar_dates.txt',
            );
            return;
          }
          const serviceId = getField(fields, colIndex!, 'service_id').trim();
          const date = getField(fields, colIndex!, 'date').trim();
          formatGtfsDateToIso(date);
          const exceptionType = parseRequiredInt(
            getField(fields, colIndex!, 'exception_type'),
            'exception_type',
            'calendar_dates.txt',
            rowNumber,
          );
          if (exceptionType !== 1 && exceptionType !== 2) {
            throw new Error(
              `Nieprawidłowy exception_type="${exceptionType}" w calendar_dates.txt (wiersz ${rowNumber}).`,
            );
          }
          if (exceptionType === 1) {
            updateDateRange(date);
          }
          insertCalendarDate.run(serviceId, date, exceptionType);
          counts.calendarDates += 1;
        });
      }

      // 5. routes.txt (wymagany)
      {
        const routesEntry = entries.get('routes.txt')!;
        const insertRoute = db.prepare(`
          INSERT INTO gtfs_routes (
            route_id, agency_id, route_short_name, route_long_name, route_desc,
            route_type, route_color, route_text_color
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, routesEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              ['route_id', 'route_short_name', 'route_type'],
              'routes.txt',
            );
            return;
          }
          const routeId = getField(fields, colIndex!, 'route_id').trim();
          const agencyId = emptyToNull(getField(fields, colIndex!, 'agency_id'));
          const shortName = getField(fields, colIndex!, 'route_short_name').trim();
          const longName = getField(fields, colIndex!, 'route_long_name').trim();
          const desc = emptyToNull(getField(fields, colIndex!, 'route_desc'));
          const routeType = parseRequiredInt(
            getField(fields, colIndex!, 'route_type'),
            'route_type',
            'routes.txt',
            rowNumber,
          );
          const color = getField(fields, colIndex!, 'route_color').trim() || '525252';
          const textColor = getField(fields, colIndex!, 'route_text_color').trim() || 'FFFFFF';
          insertRoute.run(
            routeId,
            agencyId,
            shortName,
            longName,
            desc,
            routeType,
            color,
            textColor,
          );
          counts.routes += 1;
        });
      }

      // 6. stops.txt (wymagany) + wyznaczenie grup przystanków
      {
        const stopsEntry = entries.get('stops.txt')!;
        const rawStops: RawStopInput[] = [];
        const stream = await openEntryStream(zipfile, stopsEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'],
              'stops.txt',
            );
            return;
          }
          rawStops.push({
            stopId: getField(fields, colIndex!, 'stop_id').trim(),
            stopCode: emptyToNull(getField(fields, colIndex!, 'stop_code')),
            stopName: getField(fields, colIndex!, 'stop_name').trim(),
            stopLat: parseRequiredFloat(
              getField(fields, colIndex!, 'stop_lat'),
              'stop_lat',
              'stops.txt',
              rowNumber,
            ),
            stopLon: parseRequiredFloat(
              getField(fields, colIndex!, 'stop_lon'),
              'stop_lon',
              'stops.txt',
              rowNumber,
            ),
            zoneId: emptyToNull(getField(fields, colIndex!, 'zone_id')),
          });
        });

        const { groups, stopToGroupId } = groupStops(rawStops);

        const insertStopGroup = db.prepare(`
          INSERT INTO gtfs_stop_groups (id, name, name_normalized, lat, lon)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (const group of groups) {
          insertStopGroup.run(group.id, group.name, group.nameNormalized, group.lat, group.lon);
          counts.stopGroups += 1;
        }

        const insertStop = db.prepare(`
          INSERT INTO gtfs_stops (
            stop_id, stop_code, stop_name, stop_lat, stop_lon, zone_id, group_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const stop of rawStops) {
          const groupId = stopToGroupId.get(stop.stopId)!;
          insertStop.run(
            stop.stopId,
            stop.stopCode,
            stop.stopName,
            stop.stopLat,
            stop.stopLon,
            stop.zoneId,
            groupId,
          );
          counts.stops += 1;
        }
      }

      // 7. trips.txt (wymagany)
      {
        const tripsEntry = entries.get('trips.txt')!;
        const insertTrip = db.prepare(`
          INSERT INTO gtfs_trips (
            trip_id, route_id, service_id, trip_headsign, direction_id,
            shape_id, wheelchair_accessible, brigade
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, tripsEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(fields, ['route_id', 'service_id', 'trip_id'], 'trips.txt');
            return;
          }
          const tripId = getField(fields, colIndex!, 'trip_id').trim();
          const routeId = getField(fields, colIndex!, 'route_id').trim();
          const serviceId = getField(fields, colIndex!, 'service_id').trim();
          const headsign = getField(fields, colIndex!, 'trip_headsign').trim();
          const directionId = parseOptionalInt(
            getField(fields, colIndex!, 'direction_id'),
            'direction_id',
            'trips.txt',
            rowNumber,
          );
          const shapeId = emptyToNull(getField(fields, colIndex!, 'shape_id'));
          const wheelchair = parseOptionalInt(
            getField(fields, colIndex!, 'wheelchair_accessible'),
            'wheelchair_accessible',
            'trips.txt',
            rowNumber,
          );
          const brigade = emptyToNull(getField(fields, colIndex!, 'brigade'));
          insertTrip.run(
            tripId,
            routeId,
            serviceId,
            headsign,
            directionId,
            shapeId,
            wheelchair,
            brigade,
          );
          counts.trips += 1;
        });
      }

      // 8. stop_times.txt (wymagany, strumieniowo bez buforowania w pamięci)
      {
        const stopTimesEntry = entries.get('stop_times.txt')!;
        const insertStopTime = db.prepare(`
          INSERT INTO gtfs_stop_times (
            trip_id, stop_sequence, stop_id, arrival_time_s, departure_time_s,
            stop_headsign, pickup_type, drop_off_type, shape_dist_traveled
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, stopTimesEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'],
              'stop_times.txt',
            );
            return;
          }
          const tripId = getField(fields, colIndex!, 'trip_id').trim();
          const arrivalTimeS = parseGtfsTimeToSeconds(getField(fields, colIndex!, 'arrival_time'));
          const departureTimeS = parseGtfsTimeToSeconds(
            getField(fields, colIndex!, 'departure_time'),
          );
          const stopId = getField(fields, colIndex!, 'stop_id').trim();
          const stopSequence = parseRequiredInt(
            getField(fields, colIndex!, 'stop_sequence'),
            'stop_sequence',
            'stop_times.txt',
            rowNumber,
          );
          const stopHeadsign = emptyToNull(getField(fields, colIndex!, 'stop_headsign'));
          const pickupType = parseDefaultZeroInt(
            getField(fields, colIndex!, 'pickup_type'),
            'pickup_type',
            'stop_times.txt',
            rowNumber,
          );
          const dropOffType = parseDefaultZeroInt(
            getField(fields, colIndex!, 'drop_off_type'),
            'drop_off_type',
            'stop_times.txt',
            rowNumber,
          );
          const shapeDistTraveled = parseOptionalFloat(
            getField(fields, colIndex!, 'shape_dist_traveled'),
            'shape_dist_traveled',
            'stop_times.txt',
            rowNumber,
          );
          insertStopTime.run(
            tripId,
            stopSequence,
            stopId,
            arrivalTimeS,
            departureTimeS,
            stopHeadsign,
            pickupType,
            dropOffType,
            shapeDistTraveled,
          );
          counts.stopTimes += 1;
        });
      }

      // 9. shapes.txt (opcjonalny, strumieniowo)
      const shapesEntry = entries.get('shapes.txt');
      if (shapesEntry) {
        const insertShape = db.prepare(`
          INSERT INTO gtfs_shapes (
            shape_id, shape_pt_sequence, shape_pt_lat, shape_pt_lon, shape_dist_traveled
          ) VALUES (?, ?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, shapesEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(
              fields,
              ['shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'],
              'shapes.txt',
            );
            return;
          }
          const shapeId = getField(fields, colIndex!, 'shape_id').trim();
          const lat = parseRequiredFloat(
            getField(fields, colIndex!, 'shape_pt_lat'),
            'shape_pt_lat',
            'shapes.txt',
            rowNumber,
          );
          const lon = parseRequiredFloat(
            getField(fields, colIndex!, 'shape_pt_lon'),
            'shape_pt_lon',
            'shapes.txt',
            rowNumber,
          );
          const seq = parseRequiredInt(
            getField(fields, colIndex!, 'shape_pt_sequence'),
            'shape_pt_sequence',
            'shapes.txt',
            rowNumber,
          );
          const distTraveled = parseOptionalFloat(
            getField(fields, colIndex!, 'shape_dist_traveled'),
            'shape_dist_traveled',
            'shapes.txt',
            rowNumber,
          );
          insertShape.run(shapeId, seq, lat, lon, distTraveled);
          counts.shapes += 1;
        });
      }

      // 10. transfers.txt (opcjonalny)
      const transfersEntry = entries.get('transfers.txt');
      if (transfersEntry) {
        const insertTransfer = db.prepare(`
          INSERT INTO gtfs_transfers (
            from_stop_id, to_stop_id, transfer_type, min_transfer_time
          ) VALUES (?, ?, ?, ?)
        `);
        const stream = await openEntryStream(zipfile, transfersEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(fields, ['from_stop_id', 'to_stop_id'], 'transfers.txt');
            return;
          }
          const fromStopId = getField(fields, colIndex!, 'from_stop_id').trim();
          const toStopId = getField(fields, colIndex!, 'to_stop_id').trim();
          const transferType = parseDefaultZeroInt(
            getField(fields, colIndex!, 'transfer_type'),
            'transfer_type',
            'transfers.txt',
            rowNumber,
          );
          const minTransferTime = parseOptionalInt(
            getField(fields, colIndex!, 'min_transfer_time'),
            'min_transfer_time',
            'transfers.txt',
            rowNumber,
          );
          insertTransfer.run(fromStopId, toStopId, transferType, minTransferTime);
          counts.transfers += 1;
        });
      }

      // 11. Indeksy tworzymy dopiero po wstawieniu danych.
      db.exec(GTFS_INDEX_CREATE_SQL);

      // 12. Zmaterializowana lista linii obsługujących każdą grupę przystanków (dla T06).
      db.exec(`
        INSERT INTO gtfs_stop_group_lines (stop_group_id, line)
        SELECT DISTINCT s.group_id, r.route_short_name
        FROM gtfs_stop_times st
        JOIN gtfs_stops s ON s.stop_id = st.stop_id
        JOIN gtfs_trips t ON t.trip_id = st.trip_id
        JOIN gtfs_routes r ON r.route_id = t.route_id
        ORDER BY s.group_id, r.route_short_name
      `);
      const stopGroupLinesCountRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM gtfs_stop_group_lines')
        .get() as { cnt: number };
      counts.stopGroupLines = stopGroupLinesCountRow.cnt;

      // 13. Metadane GTFS (data danych z archiwum, nie czas uruchomienia importu).
      const validFromRaw = feedStartDate ?? minCalendarDate;
      const validToRaw = feedEndDate ?? maxCalendarDate;
      if (!validFromRaw || !validToRaw) {
        throw new Error(
          'Nie udało się wyznaczyć zakresu dat obowiązywania GTFS (brak feed_info i brak wpisów w kalendarzu).',
        );
      }
      const validFrom = formatGtfsDateToIso(validFromRaw);
      const validTo = formatGtfsDateToIso(validToRaw);

      const archiveTs = extractArchiveTimestamp(entries) ?? fallbackTimestampFromIsoDate(validFrom);
      const updatedAt = archiveTs.iso;
      const attribution = formatZtmAttribution(archiveTs.ddMmYyyy);

      db.prepare(
        `
        INSERT INTO gtfs_meta (
          id, valid_from, valid_to, updated_at, attribution, feed_publisher_name, source_file
        ) VALUES (1, ?, ?, ?, ?, ?, ?)
      `,
      ).run(validFrom, validTo, updatedAt, attribution, feedPublisherName, path.basename(zipPath));

      db.exec('COMMIT');

      return {
        counts,
        validFrom,
        validTo,
        updatedAt,
        attribution,
      };
    } catch (err) {
      if (db.inTransaction) {
        db.exec('ROLLBACK');
      }
      throw err;
    }
  } finally {
    zipfile.close();
  }
}

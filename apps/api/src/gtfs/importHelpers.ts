import { createHash } from 'node:crypto';
import { haversine } from '@kanaralert/shared';
import type Database from 'better-sqlite3';

const WARSAW_TIME_ZONE = 'Europe/Warsaw';
const GTFS_TIME_RE = /^(\d+):([0-5]\d):([0-5]\d)$/;
const GTFS_DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const DAY_COLUMNS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const warsawDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const warsawDateTimeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export interface RawStopInput {
  stopId: string;
  stopCode: string | null;
  stopName: string;
  stopLat: number;
  stopLon: number;
  zoneId: string | null;
}

export interface StopGroupRecord {
  id: string;
  name: string;
  nameNormalized: string;
  lat: number;
  lon: number;
  stopIds: string[];
}

export interface StopGroupingResult {
  groups: StopGroupRecord[];
  stopToGroupId: Map<string, string>;
}

/**
 * Parsuje czas GTFS w formacie H:MM:SS lub HH:MM:SS (także >= 24:00:00, np. 25:10:00, 30:32:00)
 * na liczbę sekund od „południe minus 12 h” dnia kursowania.
 */
export function parseGtfsTimeToSeconds(raw: string): number {
  const trimmed = raw.trim();
  const match = GTFS_TIME_RE.exec(trimmed);
  if (!match) {
    throw new Error(`Nieprawidłowy format czasu GTFS: "${raw}".`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * Normalizuje nazwę przystanku do wyszukiwania bez polskich znaków i wielkości liter.
 */
export function normalizeStopName(name: string): string {
  return name
    .trim()
    .replaceAll('ł', 'l')
    .replaceAll('Ł', 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Konwertuje datę GTFS YYYYMMDD na ISO YYYY-MM-DD.
 */
export function formatGtfsDateToIso(yyyymmdd: string): string {
  const trimmed = yyyymmdd.trim();
  const match = GTFS_DATE_RE.exec(trimmed);
  if (!match) {
    throw new Error(`Nieprawidłowa data GTFS (oczekiwano YYYYMMDD): "${yyyymmdd}".`);
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Konwertuje datę wejściową (YYYY-MM-DD, YYYYMMDD lub epoch ms w strefie Europe/Warsaw)
 * na format GTFS YYYYMMDD.
 */
export function toWarsawGtfsDate(date: string | number): string {
  if (typeof date === 'number') {
    if (!Number.isFinite(date)) {
      throw new Error(`Nieprawidłowy znacznik czasu: ${String(date)}`);
    }
    const parts = warsawDateFormatter.formatToParts(new Date(date));
    const map: Record<string, string> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = part.value;
      }
    }
    return `${map.year}${map.month}${map.day}`;
  }

  const trimmed = date.trim();
  if (GTFS_DATE_RE.test(trimmed)) {
    return trimmed;
  }
  const isoMatch = ISO_DATE_RE.exec(trimmed);
  if (isoMatch) {
    return `${isoMatch[1]}${isoMatch[2]}${isoMatch[3]}`;
  }
  throw new Error(`Nieprawidłowy format daty: "${date}". Oczekiwano YYYY-MM-DD lub YYYYMMDD.`);
}

function getWarsawOffsetMinutesAtUtcMs(utcMs: number): number {
  const parts = warsawDateTimeFormatter.formatToParts(new Date(utcMs));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const wallAsUtcMs = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second),
  );
  return Math.round((wallAsUtcMs - utcMs) / 60_000);
}

/**
 * Wyznacza epoch ms dla lokalnego czasu w strefie Europe/Warsaw (YYYY-MM-DD HH:MM:SS).
 */
export function warsawWallTimeToEpochMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number {
  const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  // Pierwsze przybliżenie przesunięcia (CET/CEST) i doprecyzowanie dla granic DST.
  const offset1 = getWarsawOffsetMinutesAtUtcMs(wallAsUtcMs);
  const candidate1 = wallAsUtcMs - offset1 * 60_000;
  const offset2 = getWarsawOffsetMinutesAtUtcMs(candidate1);
  return wallAsUtcMs - offset2 * 60_000;
}

/**
 * Zwraca początek dnia rozkładowego GTFS jako epoch ms:
 * „południe (12:00:00 Europe/Warsaw) minus 12 godzin” zgodnie ze specyfikacją GTFS.
 */
export function serviceDayOriginUtcMs(date: string | number): number {
  const yyyymmdd = toWarsawGtfsDate(date);
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6));
  const day = Number(yyyymmdd.slice(6, 8));
  const noonUtcMs = warsawWallTimeToEpochMs(year, month, day, 12, 0, 0);
  return noonUtcMs - 12 * 3600 * 1000;
}

/**
 * Przelicza (dzień rozkładowy, czas GTFS w sekundach) na dokładny epoch ms.
 */
export function gtfsTimeToEpochMs(serviceDate: string | number, timeSeconds: number): number {
  return serviceDayOriginUtcMs(serviceDate) + timeSeconds * 1000;
}

/**
 * Formatuje DOS date/time z nagłówka pliku ZIP jako czas lokalny Europe/Warsaw
 * w formacie ISO 8601 z przesunięciem oraz DD.MM.YYYY do atrybucji ZTM.
 */
export function formatDosDateTimeInWarsaw(
  dosDate: number,
  dosTime: number,
): { iso: string; ddMmYyyy: string } {
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const month = (dosDate >> 5) & 0x0f;
  const day = dosDate & 0x1f;
  const hour = (dosTime >> 11) & 0x1f;
  const minute = (dosTime >> 5) & 0x3f;
  const second = (dosTime & 0x1f) * 2;

  const utcMs = warsawWallTimeToEpochMs(year, month, day, hour, minute, second);
  const offsetMinutes = getWarsawOffsetMinutesAtUtcMs(utcMs);
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMinutes);
  const offH = String(Math.floor(absOffset / 60)).padStart(2, '0');
  const offM = String(absOffset % 60).padStart(2, '0');

  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const mi = String(minute).padStart(2, '0');
  const ss = String(second).padStart(2, '0');

  return {
    iso: `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}${sign}${offH}:${offM}`,
    ddMmYyyy: `${dd}.${mm}.${yyyy}`,
  };
}

/**
 * Zwraca posortowaną listę aktywnych `service_id` dla zadanej daty
 * (`YYYY-MM-DD`, `YYYYMMDD` lub `epochMs` interpretowane w strefie `Europe/Warsaw`).
 * Łączy `gtfs_calendar` oraz wyjątki z `gtfs_calendar_dates` (1 = dodaj, 2 = usuń).
 */
export function getActiveServiceIds(db: Database.Database, date: string | number): string[] {
  const yyyymmdd = toWarsawGtfsDate(date);
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6));
  const day = Number(yyyymmdd.slice(6, 8));
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const dayColumn = DAY_COLUMNS[dayOfWeek]!;

  const active = new Set<string>();

  const calendarRows = db
    .prepare(
      `SELECT service_id FROM gtfs_calendar
       WHERE start_date <= ? AND end_date >= ? AND ${dayColumn} = 1`,
    )
    .all(yyyymmdd, yyyymmdd) as Array<{ service_id: string }>;

  for (const row of calendarRows) {
    active.add(row.service_id);
  }

  const exceptionRows = db
    .prepare('SELECT service_id, exception_type FROM gtfs_calendar_dates WHERE date = ?')
    .all(yyyymmdd) as Array<{ service_id: string; exception_type: number }>;

  for (const row of exceptionRows) {
    if (row.exception_type === 1) {
      active.add(row.service_id);
    } else if (row.exception_type === 2) {
      active.delete(row.service_id);
    }
  }

  return Array.from(active).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function compareStringsAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function makeDeterministicGroupId(stopName: string, sortedStopIds: string[]): string {
  const hash = createHash('sha256')
    .update(`${stopName}\0${sortedStopIds.join('\0')}`)
    .digest('hex')
    .slice(0, 16);
  return `sg_${hash}`;
}

/**
 * Grupuje słupki przystankowe o tej samej nazwie (`stopName`) i odległości <= `maxDistanceM` (domyślnie 500 m).
 *
 * Przechodniość: używa składowych spójnych (single-linkage / BFS w grafie odległości <= maxDistanceM).
 * Jeśli A–B <= 500 m oraz B–C <= 500 m, a A–C > 500 m, wszystkie trzy trafiają do jednej grupy.
 * Dzięki temu podział jest kanoniczny i w 100% niezależny od kolejności wierszy w `stops.txt`.
 *
 * Id grupy oraz jej średnie współrzędne są wyliczane po posortowaniu `stopId` leksykograficznie,
 * co gwarantuje pełny determinizm niezależnie od kolejności danych wejściowych.
 */
export function groupStops(stops: readonly RawStopInput[], maxDistanceM = 500): StopGroupingResult {
  const byName = new Map<string, RawStopInput[]>();
  for (const stop of stops) {
    const list = byName.get(stop.stopName);
    if (list) {
      list.push(stop);
    } else {
      byName.set(stop.stopName, [stop]);
    }
  }

  const groups: StopGroupRecord[] = [];
  const stopToGroupId = new Map<string, string>();

  const sortedNames = Array.from(byName.keys()).sort(compareStringsAsc);

  for (const name of sortedNames) {
    const bucket = byName
      .get(name)!
      .slice()
      .sort((a, b) => compareStringsAsc(a.stopId, b.stopId));
    const n = bucket.length;
    const visited = new Uint8Array(n);

    for (let i = 0; i < n; i += 1) {
      if (visited[i] === 1) {
        continue;
      }

      const component: RawStopInput[] = [];
      const queue: number[] = [i];
      visited[i] = 1;

      while (queue.length > 0) {
        const currentIdx = queue.shift()!;
        const current = bucket[currentIdx]!;
        component.push(current);

        for (let j = 0; j < n; j += 1) {
          if (visited[j] === 1) {
            continue;
          }
          const candidate = bucket[j]!;
          const dist = haversine(
            { lat: current.stopLat, lon: current.stopLon },
            { lat: candidate.stopLat, lon: candidate.stopLon },
          );
          if (dist <= maxDistanceM) {
            visited[j] = 1;
            queue.push(j);
          }
        }
      }

      component.sort((a, b) => compareStringsAsc(a.stopId, b.stopId));
      const stopIds = component.map((s) => s.stopId);
      const groupId = makeDeterministicGroupId(name, stopIds);

      let sumLat = 0;
      let sumLon = 0;
      for (const s of component) {
        sumLat += s.stopLat;
        sumLon += s.stopLon;
        stopToGroupId.set(s.stopId, groupId);
      }

      groups.push({
        id: groupId,
        name,
        nameNormalized: normalizeStopName(name),
        lat: roundCoord(sumLat / component.length),
        lon: roundCoord(sumLon / component.length),
        stopIds,
      });
    }
  }

  groups.sort((a, b) => compareStringsAsc(a.id, b.id));
  return { groups, stopToGroupId };
}

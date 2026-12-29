import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createManualClock } from '../apps/api/src/clock';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from '../apps/api/src/gtfs/importTestHelpers';
import {
  buildZtmArchiveDownloadUrl,
  cleanupStaleStagingDirs,
  computeFileSha256,
  decideLiveArchivePlan,
  downloadAndVerifyZtmArchive,
  fetchZtmGtfsListing,
  getWarsawTodayYmd,
  inspectGtfsZipValidity,
  parseArchiveFileName,
  parseZtmGtfsListingHtml,
  parseZtmModifiedTimestamp,
  prepareLiveGtfs,
  readLiveDbImportedMeta,
  selectArchiveForDate,
  writeLiveDbImportedMeta,
  type LiveDbGtfsStatus,
  type LocalLiveArchive,
} from './liveGtfs';
import {
  createLineStreamParser,
  createScheduleValidityWatcher,
  parseApiLiveLogEvent,
} from './liveMonitor';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createPatchedMiniGtfsZip(
  targetZipPath: string,
  dates: { startYmd: string; endYmd: string; omitRequiredFile?: string },
): Promise<string> {
  const workDir = createTempDir('kanaralert-live-zip-src-');
  for (const file of fs.readdirSync(FICTIONAL_MINI_GTFS_DIR)) {
    if (file === dates.omitRequiredFile) {
      continue;
    }
    let content = fs.readFileSync(path.join(FICTIONAL_MINI_GTFS_DIR, file), 'utf8');
    if (file === 'calendar.txt' || file === 'feed_info.txt') {
      content = content.replaceAll('20261214', dates.startYmd).replaceAll('20261220', dates.endYmd);
    }
    fs.writeFileSync(path.join(workDir, file), content, 'utf8');
  }
  return buildZipFromDir(workDir, targetZipPath);
}

const SAMPLE_ZTM_HTML = `
<html><body>
<h2>Dostępne pliki ZTMPoznanGTFS.zip:</h2>
<div class="table-responsive"><table class="text-center">
<thead><tr><th>Nazwa pliku</th><th>Rozmiar</th><th>Ostatnia modyfikacja</th><th>Pobierz</th></tr></thead>
<tbody>
<tr><td>20261230_20261231.zip</td><td>5.26 MB</td><td>29.12.2026, 10:19:40</td><td><a href="https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/?file=20261230_20261231.zip" download>Pobierz</a></td></tr>
<tr><td>20261227_20261229.zip</td><td>6.63 MB</td><td>25.12.2026, 18:07:26</td><td><a href="https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/?file=20261227_20261229.zip" download>Pobierz</a></td></tr>
<tr><td>20261221_20261222.zip</td><td>6.03 MB</td><td>18.12.2026, 11:39:48</td><td><a href="https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/?file=20261221_20261222.zip" download>Pobierz</a></td></tr>
<tr><td>20261215_20261223.zip</td><td>10.78 MB</td><td>14.12.2026, 11:09:41</td><td><a href="https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/?file=20261215_20261223.zip" download>Pobierz</a></td></tr>
<tr><td>../zly_plik.zip</td><td>1 MB</td><td>29.12.2026, 10:00:00</td><td><a href="#">Pobierz</a></td></tr>
</tbody></table></div>
</body></html>
`;

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('liveGtfs: walidacja nazw, parsowanie strony ZTM i wybór archiwum', () => {
  it('waliduje ściśle nazwę pliku ^\\d{8}_\\d{8}\\.zip$ i odrzuca niebezpieczne lub błędne daty', () => {
    expect(parseArchiveFileName('20261227_20261229.zip')).toEqual({
      fileName: '20261227_20261229.zip',
      startYmd: '20261227',
      endYmd: '20261229',
    });

    for (const bad of [
      '../20261227_20261229.zip',
      'dir/20261227_20261229.zip',
      '20261227_20261229.zip?foo=bar',
      'ZTMPoznanGTFS.zip',
      '20261230_20261229.zip', // koniec przed początkiem
      '20260230_20260231.zip', // nieistniejący dzień kalendarza
      '20261301_20261305.zip', // nieistniejący miesiąc
      '20261227_20261229.ZIP',
    ]) {
      expect(parseArchiveFileName(bad), `powinien odrzucić: ${bad}`).toBeNull();
      expect(() => buildZtmArchiveDownloadUrl(bad)).toThrow();
    }

    expect(buildZtmArchiveDownloadUrl('20261227_20261229.zip')).toBe(
      'https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/?file=20261227_20261229.zip',
    );
  });

  it('parsuje tabelę HTML ZTM i wykrywa zmianę formatu strony', () => {
    const parsed = parseZtmGtfsListingHtml(SAMPLE_ZTM_HTML);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.entries.map((e) => e.fileName)).toEqual([
        '20261230_20261231.zip',
        '20261227_20261229.zip',
        '20261221_20261222.zip',
        '20261215_20261223.zip',
      ]);
      expect(parsed.entries[0]!.modifiedAtMs).toBe(
        parseZtmModifiedTimestamp('29.12.2026, 10:19:40'),
      );
    }

    const changedPage = parseZtmGtfsListingHtml(
      '<html><body><h1>Nowa strona ZTM</h1></body></html>',
    );
    expect(changedPage.ok).toBe(false);
    if (!changedPage.ok) {
      expect(changedPage.errorKind).toBe('parse');
      expect(changedPage.message).toContain('nieoczekiwany format');
    }
  });

  it('wybiera nakładające się archiwum o najpóźniejszym początku oraz rozróżnia 23:59 i 00:01 w Warszawie', () => {
    const parsed = parseZtmGtfsListingHtml(SAMPLE_ZTM_HTML);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    // 22.12: pasują 20261215_20261223 oraz 20261221_20261222 — wygrywa późniejszy początek (20261221)
    expect(selectArchiveForDate(parsed.entries, '20261222')?.fileName).toBe(
      '20261221_20261222.zip',
    );
    // 23.12: pasuje już tylko 20261215_20261223
    expect(selectArchiveForDate(parsed.entries, '20261223')?.fileName).toBe(
      '20261215_20261223.zip',
    );
    // Brak pasującego archiwum (np. 2026-12-25 lub 2027-01-05)
    expect(selectArchiveForDate(parsed.entries, '20270105')).toBeNull();

    // 23:59 w Warszawie (22:59 UTC) -> nadal 29.12 -> 20261227_20261229.zip
    const clockBeforeMidnight = createManualClock(Date.parse('2026-12-29T22:59:00Z'));
    const ymdBefore = getWarsawTodayYmd(clockBeforeMidnight);
    expect(ymdBefore).toBe('20261229');
    expect(selectArchiveForDate(parsed.entries, ymdBefore)?.fileName).toBe('20261227_20261229.zip');

    // 00:01 w Warszawie (23:01 UTC tego samego dnia w UTC!) -> już 30.12 -> 20261230_20261231.zip
    const clockAfterMidnight = createManualClock(Date.parse('2026-12-29T23:01:00Z'));
    const ymdAfter = getWarsawTodayYmd(clockAfterMidnight);
    expect(ymdAfter).toBe('20261230');
    expect(selectArchiveForDate(parsed.entries, ymdAfter)?.fileName).toBe('20261230_20261231.zip');
  });
});

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

describe('liveGtfs: decyzje cache, pobieranie, walidacja ZIP i obsługa błędów (offline)', () => {
  it('ponownie używa zapisanego pliku i bazy; pobiera ponownie dopiero gdy stary nie obejmuje dziś lub ZTM wydał nowszy', () => {
    const parsed = parseZtmGtfsListingHtml(SAMPLE_ZTM_HTML);
    if (!parsed.ok) {
      throw new Error('unexpected');
    }

    const cachedDec29: LocalLiveArchive = {
      fileName: '20261227_20261229.zip',
      filePath: '/tmp/live/20261227_20261229.zip',
      startYmd: '20261227',
      endYmd: '20261229',
      validFromYmd: '20261227',
      validToYmd: '20261229',
      mtimeMs: Date.parse('2026-12-29T08:00:00+01:00'),
      sha256: HASH_A,
      validForToday: true,
    };
    const dbDec29: LiveDbGtfsStatus = {
      hasData: true,
      validFromIso: '2026-12-27',
      validToIso: '2026-12-29',
      validFromYmd: '20261227',
      validToYmd: '20261229',
      sourceFile: '20261227_20261229.zip',
      sourceSha256: HASH_A,
    };

    // Ten sam plik w cache i w bazie (zgodny skrót SHA-256) -> bez pobierania i bez importu
    const reuseDb = decideLiveArchivePlan({
      todayYmd: '20261229',
      remoteResult: parsed,
      localArchives: [cachedDec29],
      dbStatus: dbDec29,
    });
    expect(reuseDb.kind).toBe('use_existing_db');

    // Ta sama nazwa pliku w cache, ale inny skrót SHA-256 niż w bazie -> musi zaimportować
    const changedHashSameName = decideLiveArchivePlan({
      todayYmd: '20261229',
      remoteResult: parsed,
      localArchives: [{ ...cachedDec29, sha256: HASH_B }],
      dbStatus: dbDec29,
    });
    expect(changedHashSameName.kind).toBe('use_cached_zip');
    if (changedHashSameName.kind === 'use_cached_zip') {
      expect(changedHashSameName.fallbacks[0]?.kind).toBe('use_existing_db');
    }

    // Plik w cache jest, ale baza pusta -> import bez pobierania
    const reuseZip = decideLiveArchivePlan({
      todayYmd: '20261229',
      remoteResult: parsed,
      localArchives: [cachedDec29],
      dbStatus: null,
    });
    expect(reuseZip.kind).toBe('use_cached_zip');

    // Stary plik nie obejmuje dziś (30.12) -> pobierz 20261230_20261231.zip
    const expiredCache = decideLiveArchivePlan({
      todayYmd: '20261230',
      remoteResult: parsed,
      localArchives: [{ ...cachedDec29, validForToday: false }],
      dbStatus: dbDec29,
    });
    expect(expiredCache.kind).toBe('download_and_import');
    if (expiredCache.kind === 'download_and_import') {
      expect(expiredCache.entry.fileName).toBe('20261230_20261231.zip');
      expect(expiredCache.fallbacks).toEqual([]);
    }

    // ZTM wydał nowsze nakładające się archiwum na dziś (22.12: mamy 15..23, ZTM ma 21..22)
    const cachedOldOverlap: LocalLiveArchive = {
      fileName: '20261215_20261223.zip',
      filePath: '/tmp/live/20261215_20261223.zip',
      startYmd: '20261215',
      endYmd: '20261223',
      validFromYmd: '20261215',
      validToYmd: '20261223',
      mtimeMs: Date.parse('2026-12-20T08:00:00+01:00'),
      sha256: HASH_A,
      validForToday: true,
    };
    const newerOverlap = decideLiveArchivePlan({
      todayYmd: '20261222',
      remoteResult: parsed,
      localArchives: [cachedOldOverlap],
      dbStatus: null,
    });
    expect(newerOverlap.kind).toBe('download_and_import');
    if (newerOverlap.kind === 'download_and_import') {
      expect(newerOverlap.entry.fileName).toBe('20261221_20261222.zip');
      expect(newerOverlap.fallbacks[0]?.fileName).toBe('20261215_20261223.zip');
    }
  });

  it('obsługuje brak internetu i zmianę strony ZTM: startuje z zapisanym rozkładem albo daje zrozumiały błąd', () => {
    const cachedDec29: LocalLiveArchive = {
      fileName: '20261227_20261229.zip',
      filePath: '/tmp/live/20261227_20261229.zip',
      startYmd: '20261227',
      endYmd: '20261229',
      validFromYmd: '20261227',
      validToYmd: '20261229',
      mtimeMs: Date.parse('2026-12-29T08:00:00+01:00'),
      sha256: HASH_A,
      validForToday: true,
    };

    const offlineError = {
      ok: false as const,
      errorKind: 'network' as const,
      message: 'Nie udało się pobrać listy archiwów GTFS ze strony ZTM Poznań (fetch failed).',
    };

    const offlineWithCache = decideLiveArchivePlan({
      todayYmd: '20261229',
      remoteResult: offlineError,
      localArchives: [cachedDec29],
      dbStatus: null,
    });
    expect(offlineWithCache.kind).toBe('use_cached_zip');
    if (offlineWithCache.kind === 'use_cached_zip') {
      expect(offlineWithCache.warning).toContain('fetch failed');
      expect(offlineWithCache.warning).toContain('20261227_20261229.zip');
    }

    const offlineNoCache = decideLiveArchivePlan({
      todayYmd: '20261229',
      remoteResult: offlineError,
      localArchives: [],
      dbStatus: null,
    });
    expect(offlineNoCache.kind).toBe('error');
    if (offlineNoCache.kind === 'error') {
      expect(offlineNoCache.message).toContain('Brak zapisanego lokalnie rozkładu GTFS');
    }

    const changedPageNoCache = decideLiveArchivePlan({
      todayYmd: '20261229',
      remoteResult: parseZtmGtfsListingHtml('<html>changed</html>'),
      localArchives: [],
      dbStatus: null,
    });
    expect(changedPageNoCache.kind).toBe('error');
    if (changedPageNoCache.kind === 'error') {
      expect(changedPageNoCache.message).toContain('nieoczekiwany format');
    }
  });

  it('pobiera do pliku tymczasowego, weryfikuje zakres dat w środku ZIP i odrzuca uszkodzony plik bez zostawiania śmieci', async () => {
    const tmpDir = createTempDir('kanaralert-live-dl-');
    const liveDir = path.join(tmpDir, 'live');
    const validZipSrc = await createPatchedMiniGtfsZip(path.join(tmpDir, 'valid.zip'), {
      startYmd: '20261227',
      endYmd: '20261229',
    });
    const wrongDatesZipSrc = await createPatchedMiniGtfsZip(path.join(tmpDir, 'wrong-dates.zip'), {
      startYmd: '20261215',
      endYmd: '20261220',
    });
    const incompleteZipSrc = await createPatchedMiniGtfsZip(path.join(tmpDir, 'incomplete.zip'), {
      startYmd: '20261227',
      endYmd: '20261229',
      omitRequiredFile: 'stop_times.txt',
    });

    // 1. Uszkodzony ZIP (nie jest ZIP-em)
    const corruptRes = await downloadAndVerifyZtmArchive({
      fileName: '20261227_20261229.zip',
      liveDir,
      todayYmd: '20261229',
      fetchImpl: async () => new Response(Buffer.from('to nie jest zip'), { status: 200 }),
    });
    expect(corruptRes.ok).toBe(false);
    if (!corruptRes.ok) {
      expect(corruptRes.message).toContain('uszkodzony lub niepoprawny');
    }
    expect(fs.readdirSync(liveDir)).toEqual([]);

    // 2. ZIP z niepasującym zakresem dat w środku
    const wrongDatesRes = await downloadAndVerifyZtmArchive({
      fileName: '20261227_20261229.zip',
      liveDir,
      todayYmd: '20261229',
      fetchImpl: async () => new Response(fs.readFileSync(wrongDatesZipSrc), { status: 200 }),
    });
    expect(wrongDatesRes.ok).toBe(false);
    if (!wrongDatesRes.ok) {
      expect(wrongDatesRes.message).toContain('2026-12-15..2026-12-20');
      expect(wrongDatesRes.message).toContain('2026-12-29');
    }
    expect(fs.readdirSync(liveDir)).toEqual([]);

    // 3. ZIP bez wymaganego pliku stop_times.txt
    const incompleteRes = await downloadAndVerifyZtmArchive({
      fileName: '20261227_20261229.zip',
      liveDir,
      todayYmd: '20261229',
      fetchImpl: async () => new Response(fs.readFileSync(incompleteZipSrc), { status: 200 }),
    });
    expect(incompleteRes.ok).toBe(false);
    if (!incompleteRes.ok) {
      expect(incompleteRes.message).toContain('stop_times.txt');
    }

    // 4. Przekroczenie limitu rozmiaru
    const tooBigRes = await downloadAndVerifyZtmArchive({
      fileName: '20261227_20261229.zip',
      liveDir,
      todayYmd: '20261229',
      maxBytes: 100,
      fetchImpl: async () => new Response(fs.readFileSync(validZipSrc), { status: 200 }),
    });
    expect(tooBigRes.ok).toBe(false);
    if (!tooBigRes.ok) {
      expect(tooBigRes.message).toContain('limit rozmiaru');
    }
    expect(fs.readdirSync(liveDir)).toEqual([]);

    // 5. Poprawny ZIP przechodzi weryfikację i trafia na docelową ścieżkę
    const okRes = await downloadAndVerifyZtmArchive({
      fileName: '20261227_20261229.zip',
      liveDir,
      todayYmd: '20261229',
      fetchImpl: async () => new Response(fs.readFileSync(validZipSrc), { status: 200 }),
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.validFromIso).toBe('2026-12-27');
      expect(okRes.validToIso).toBe('2026-12-29');
      expect(fs.existsSync(okRes.filePath)).toBe(true);
    }
    expect(fs.readdirSync(liveDir)).toEqual(['20261227_20261229.zip']);

    const inspected = await inspectGtfsZipValidity(path.join(liveDir, '20261227_20261229.zip'));
    expect(inspected).toEqual({
      ok: true,
      validFromYmd: '20261227',
      validToYmd: '20261229',
      validFromIso: '2026-12-27',
      validToIso: '2026-12-29',
    });
  });

  it('prepareLiveGtfs: pierwszy start pobiera i importuje raz, drugi nie pobiera ani nie importuje, a uszkodzony nowy plik wraca do cache', async () => {
    const tmpDir = createTempDir('kanaralert-live-orch-');
    const liveDir = path.join(tmpDir, 'live');
    const dbPath = path.join(tmpDir, 'live.sqlite');
    const validZipBytes = fs.readFileSync(
      await createPatchedMiniGtfsZip(path.join(tmpDir, 'src.zip'), {
        startYmd: '20261227',
        endYmd: '20261229',
      }),
    );

    const clock = createManualClock(Date.parse('2026-12-29T12:00:00+01:00'));
    let listRequests = 0;
    let downloadRequests = 0;
    let importCalls = 0;
    let currentDbStatus: LiveDbGtfsStatus | null = null;

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('gtfsfiles')) {
        listRequests += 1;
        return new Response(SAMPLE_ZTM_HTML, { status: 200 });
      }
      downloadRequests += 1;
      return new Response(validZipBytes, { status: 200 });
    };

    // Start 1: czysta baza i pusty cache
    const run1 = await prepareLiveGtfs({
      liveDir,
      dbPath,
      clock,
      fetchImpl: fakeFetch,
      readDbStatus: async () => currentDbStatus,
      importGtfs: async ({ gtfsZip }) => {
        importCalls += 1;
        // Podczas importu plik leży w katalogu tymczasowym, ale zachowuje docelową nazwę bazową
        expect(path.basename(gtfsZip)).toBe('20261227_20261229.zip');
        currentDbStatus = {
          hasData: true,
          validFromIso: '2026-12-27',
          validToIso: '2026-12-29',
          validFromYmd: '20261227',
          validToYmd: '20261229',
          sourceFile: path.basename(gtfsZip),
          sourceSha256: null,
        };
      },
      recordImportedMeta: (meta) => {
        writeLiveDbImportedMeta(dbPath, meta);
        if (currentDbStatus) {
          currentDbStatus = { ...currentDbStatus, sourceSha256: meta.sha256 };
        }
      },
    });

    expect(run1.downloaded).toBe(true);
    expect(run1.imported).toBe(true);
    expect(run1.fileName).toBe('20261227_20261229.zip');
    expect(listRequests).toBe(1);
    expect(downloadRequests).toBe(1);
    expect(importCalls).toBe(1);
    expect(readLiveDbImportedMeta(dbPath)?.sha256).toBe(
      computeFileSha256(path.join(liveDir, '20261227_20261229.zip')),
    );

    // Start 2: ten sam dzień -> tylko 1 zapytanie o listę, 0 pobrań pliku, 0 importów
    const run2 = await prepareLiveGtfs({
      liveDir,
      dbPath,
      clock,
      fetchImpl: fakeFetch,
      readDbStatus: async () => currentDbStatus,
      importGtfs: async () => {
        importCalls += 1;
      },
    });

    expect(run2.downloaded).toBe(false);
    expect(run2.imported).toBe(false);
    expect(listRequests).toBe(2);
    expect(downloadRequests).toBe(1);
    expect(importCalls).toBe(1);

    // Start 3: ZTM ogłasza nowsze archiwum 20261229_20261229.zip, ale zwraca uszkodzony plik -> fallback do działającej bazy!
    const htmlWithCorruptNewer = SAMPLE_ZTM_HTML.replace(
      '<tbody>',
      '<tbody><tr><td>20261229_20261229.zip</td><td>4 MB</td><td>29.12.2026, 11:00:00</td><td><a href="#">Pobierz</a></td></tr>',
    );
    const run3 = await prepareLiveGtfs({
      liveDir,
      dbPath,
      clock,
      fetchImpl: async (input) => {
        if (String(input).includes('gtfsfiles')) {
          return new Response(htmlWithCorruptNewer, { status: 200 });
        }
        return new Response(Buffer.from('corrupt-zip-body'), { status: 200 });
      },
      readDbStatus: async () => currentDbStatus,
      importGtfs: async () => {
        importCalls += 1;
      },
    });

    expect(run3.downloaded).toBe(false);
    expect(run3.imported).toBe(false);
    expect(run3.fileName).toBe('20261227_20261229.zip');
    expect(run3.warnings.length).toBe(1);
    expect(run3.warnings[0]).toContain('uszkodzony lub niepoprawny');

    // fetchZtmGtfsListing obsługuje błąd HTTP 503
    const httpErr = await fetchZtmGtfsListing({
      fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
    });
    expect(httpErr.ok).toBe(false);
    if (!httpErr.ok) {
      expect(httpErr.errorKind).toBe('http');
      expect(httpErr.message).toContain('HTTP 503');
    }
  });

  it('nowsza wersja archiwum o tej samej nazwie po przerwanym lub nieudanym imporcie nie nadpisuje cache i jest importowana w kolejnym starcie', async () => {
    const tmpDir = createTempDir('kanaralert-live-same-name-');
    const liveDir = path.join(tmpDir, 'live');
    const dbPath = path.join(tmpDir, 'live.sqlite');

    const v1ZipPath = await createPatchedMiniGtfsZip(path.join(tmpDir, 'v1.zip'), {
      startYmd: '20261227',
      endYmd: '20261229',
    });
    const v1Bytes = fs.readFileSync(v1ZipPath);
    const v1Sha = computeFileSha256(v1ZipPath);

    // Wersja v2 ma tę samą nazwę pliku, ale inną zawartość w feed_info.txt
    const v2Dir = createTempDir('kanaralert-live-v2-src-');
    for (const file of fs.readdirSync(FICTIONAL_MINI_GTFS_DIR)) {
      let content = fs.readFileSync(path.join(FICTIONAL_MINI_GTFS_DIR, file), 'utf8');
      if (file === 'calendar.txt' || file === 'feed_info.txt') {
        content = content.replaceAll('20261214', '20261227').replaceAll('20261220', '20261229');
      }
      if (file === 'feed_info.txt') {
        content = content.replace('Zmyślony Przewoźnik Demo', 'Zmyślony Przewoźnik Demo v2');
      }
      fs.writeFileSync(path.join(v2Dir, file), content, 'utf8');
    }
    const v2ZipPath = await buildZipFromDir(v2Dir, path.join(tmpDir, 'v2.zip'));
    const v2Bytes = fs.readFileSync(v2ZipPath);
    const v2Sha = computeFileSha256(v2ZipPath);
    expect(v2Sha).not.toBe(v1Sha);

    const clock = createManualClock(Date.parse('2026-12-29T12:00:00+01:00'));
    let currentBytes = v1Bytes;
    let currentDbStatus: LiveDbGtfsStatus | null = null;
    let failImport = false;
    let importCount = 0;

    const makeFetch = (): typeof fetch => async (input) => {
      if (String(input).includes('gtfsfiles')) {
        return new Response(SAMPLE_ZTM_HTML, { status: 200 });
      }
      return new Response(currentBytes, { status: 200 });
    };

    const runOptions = () => ({
      liveDir,
      dbPath,
      clock,
      fetchImpl: makeFetch(),
      readDbStatus: async () => currentDbStatus,
      importGtfs: async ({ gtfsZip }: { readonly dbPath: string; readonly gtfsZip: string }) => {
        importCount += 1;
        if (failImport) {
          throw new Error('Przerwano import (symulacja Ctrl+C / błędu SQLite)');
        }
        currentDbStatus = {
          hasData: true,
          validFromIso: '2026-12-27',
          validToIso: '2026-12-29',
          validFromYmd: '20261227',
          validToYmd: '20261229',
          sourceFile: path.basename(gtfsZip),
          sourceSha256: null,
        };
      },
      recordImportedMeta: (meta: {
        readonly fileName: string;
        readonly sha256: string;
        readonly validFromIso: string;
        readonly validToIso: string;
      }) => {
        writeLiveDbImportedMeta(dbPath, meta);
        if (currentDbStatus) {
          currentDbStatus = { ...currentDbStatus, sourceSha256: meta.sha256 };
        }
      },
    });

    // Start 1: pobranie i import v1
    const r1 = await prepareLiveGtfs(runOptions());
    expect(r1.downloaded).toBe(true);
    expect(r1.imported).toBe(true);
    expect(currentDbStatus?.sourceSha256).toBe(v1Sha);

    // ZTM publikuje v2 o tej samej nazwie (symulujemy starszy mtime lokalnego pliku)
    const cachedFilePath = path.join(liveDir, '20261227_20261229.zip');
    const oldTime = new Date(Date.parse('2026-12-01T00:00:00Z'));
    fs.utimesSync(cachedFilePath, oldTime, oldTime);
    currentBytes = v2Bytes;

    // Start 2: import v2 nie udaje się / zostaje przerwany -> stary dobry plik w cache NIE zostaje nadpisany!
    failImport = true;
    const r2 = await prepareLiveGtfs(runOptions());
    expect(r2.downloaded).toBe(false);
    expect(r2.imported).toBe(false);
    expect(r2.warnings[0]).toContain('nie powiódł się');
    expect(computeFileSha256(cachedFilePath)).toBe(v1Sha);
    expect(currentDbStatus?.sourceSha256).toBe(v1Sha);
    expect(fs.readdirSync(liveDir)).toEqual(['20261227_20261229.zip']);

    // Start 3: ponowna próba (import już przechodzi) -> MUSI pobrać i zaimportować v2!
    failImport = false;
    const r3 = await prepareLiveGtfs(runOptions());
    expect(r3.downloaded).toBe(true);
    expect(r3.imported).toBe(true);
    expect(computeFileSha256(cachedFilePath)).toBe(v2Sha);
    expect(currentDbStatus?.sourceSha256).toBe(v2Sha);
    expect(importCount).toBe(3);

    // Start 4: teraz wszystko aktualne -> 0 pobrań i 0 importów
    const r4 = await prepareLiveGtfs(runOptions());
    expect(r4.downloaded).toBe(false);
    expect(r4.imported).toBe(false);
    expect(importCount).toBe(3);

    // Sprzątanie osieroconych katalogów .staging-* po gwałtownym przerwaniu
    const staleDir = path.join(liveDir, '.staging-99999-deadbeef');
    fs.mkdirSync(staleDir, { recursive: true });
    fs.writeFileSync(path.join(staleDir, '20261227_20261229.zip'), 'partial');
    cleanupStaleStagingDirs(liveDir);
    expect(fs.readdirSync(liveDir)).toEqual(['20261227_20261229.zip']);
  });

  it('nieudany import nowego archiwum (inna nazwa) ani uszkodzonego pliku w cache nie wywraca kolejnego startu (online i offline)', async () => {
    const tmpDir = createTempDir('kanaralert-live-unimportable-');
    const liveDir = path.join(tmpDir, 'live');
    const dbPath = path.join(tmpDir, 'live.sqlite');

    const goodZipSrc = await createPatchedMiniGtfsZip(path.join(tmpDir, 'good.zip'), {
      startYmd: '20261227',
      endYmd: '20261229',
    });
    const goodBytes = fs.readFileSync(goodZipSrc);

    const newerBadZipSrc = await createPatchedMiniGtfsZip(path.join(tmpDir, 'newer-bad.zip'), {
      startYmd: '20261229',
      endYmd: '20261229',
    });
    const newerBadBytes = fs.readFileSync(newerBadZipSrc);

    const clock = createManualClock(Date.parse('2026-12-29T12:00:00+01:00'));
    let currentDbStatus: LiveDbGtfsStatus | null = null;

    // 1. Najpierw poprawny start na 20261227_20261229.zip
    await prepareLiveGtfs({
      liveDir,
      dbPath,
      clock,
      fetchImpl: async (input) =>
        String(input).includes('gtfsfiles')
          ? new Response(SAMPLE_ZTM_HTML, { status: 200 })
          : new Response(goodBytes, { status: 200 }),
      readDbStatus: async () => currentDbStatus,
      importGtfs: async ({ gtfsZip }) => {
        currentDbStatus = {
          hasData: true,
          validFromIso: '2026-12-27',
          validToIso: '2026-12-29',
          validFromYmd: '20261227',
          validToYmd: '20261229',
          sourceFile: path.basename(gtfsZip),
          sourceSha256: null,
        };
      },
      recordImportedMeta: (meta) => {
        writeLiveDbImportedMeta(dbPath, meta);
        if (currentDbStatus) {
          currentDbStatus = { ...currentDbStatus, sourceSha256: meta.sha256 };
        }
      },
    });

    // 2. ZTM publikuje nowsze archiwum 20261229_20261229.zip, które przechodzi inspectGtfsZipValidity,
    //    ale importGtfs rzuca błąd (np. zły CSV w stop_times.txt)
    const htmlWithNewer = SAMPLE_ZTM_HTML.replace(
      '<tbody>',
      '<tbody><tr><td>20261229_20261229.zip</td><td>4 MB</td><td>29.12.2026, 11:00:00</td><td><a href="#">Pobierz</a></td></tr>',
    );
    const runWithUnimportableNewer = () =>
      prepareLiveGtfs({
        liveDir,
        dbPath,
        clock,
        fetchImpl: async (input) =>
          String(input).includes('gtfsfiles')
            ? new Response(htmlWithNewer, { status: 200 })
            : new Response(newerBadBytes, { status: 200 }),
        readDbStatus: async () => currentDbStatus,
        importGtfs: async ({ gtfsZip }) => {
          if (path.basename(gtfsZip) === '20261229_20261229.zip') {
            throw new Error('Błąd CSV w stop_times.txt');
          }
        },
      });

    // Dwa kolejne starty: oba muszą wystartować z ostrzeżeniem na 20261227_20261229.zip,
    // a nieimportowalny plik nie może zostać wpisany do cache
    const firstAttempt = await runWithUnimportableNewer();
    expect(firstAttempt.fileName).toBe('20261227_20261229.zip');
    expect(firstAttempt.imported).toBe(false);
    expect(firstAttempt.warnings[0]).toContain('Błąd CSV w stop_times.txt');
    expect(fs.readdirSync(liveDir)).toEqual(['20261227_20261229.zip']);

    const secondAttempt = await runWithUnimportableNewer();
    expect(secondAttempt.fileName).toBe('20261227_20261229.zip');
    expect(secondAttempt.imported).toBe(false);
    expect(secondAttempt.warnings[0]).toContain('Błąd CSV w stop_times.txt');

    // 3. Nawet jeśli nieimportowalny plik już leży w cache (np. po ręcznym skopiowaniu),
    //    zarówno start online, jak i offline przechodzą awaryjnie na działającą bazę!
    fs.writeFileSync(path.join(liveDir, '20261229_20261229.zip'), newerBadBytes);

    const onlineWithBadCache = await runWithUnimportableNewer();
    expect(onlineWithBadCache.fileName).toBe('20261227_20261229.zip');
    expect(onlineWithBadCache.imported).toBe(false);
    expect(onlineWithBadCache.warnings[0]).toContain('Błąd CSV w stop_times.txt');

    const offlineWithBadCache = await prepareLiveGtfs({
      liveDir,
      dbPath,
      clock,
      fetchImpl: async () => {
        throw new Error('ENOTFOUND ztm.poznan.pl');
      },
      readDbStatus: async () => currentDbStatus,
      importGtfs: async ({ gtfsZip }) => {
        if (path.basename(gtfsZip) === '20261229_20261229.zip') {
          throw new Error('Błąd CSV w stop_times.txt');
        }
      },
    });
    expect(offlineWithBadCache.fileName).toBe('20261227_20261229.zip');
    expect(offlineWithBadCache.imported).toBe(false);
    expect(offlineWithBadCache.warnings.join(' ')).toContain('Błąd CSV w stop_times.txt');

    // 4. Bez działającej bazy ani działającego drugiego pliku w cache -> zrozumiały błąd
    fs.rmSync(path.join(liveDir, '20261227_20261229.zip'), { force: true });
    await expect(
      prepareLiveGtfs({
        liveDir,
        dbPath,
        clock,
        fetchImpl: async () => {
          throw new Error('ENOTFOUND ztm.poznan.pl');
        },
        readDbStatus: async () => null,
        importGtfs: async () => {
          throw new Error('Błąd CSV w stop_times.txt');
        },
      }),
    ).rejects.toThrow(/Brak działającego zapisanego rozkładu GTFS/);
  });
});

describe('liveMonitor (logi dopasowania RT i wygasanie ważności rozkładu)', () => {
  it('parsuje zdarzenia JSON ze strumienia stdout serwera API nawet po podziale na kawałki', () => {
    const events: ReturnType<typeof parseApiLiveLogEvent>[] = [];
    const parser = createLineStreamParser((line) => {
      events.push(parseApiLiveLogEvent(line));
    });

    const line1 = JSON.stringify({
      level: 30,
      event: 'rt_live_match',
      matched: 434,
      total: 434,
      percent: 100,
      lowMatchWarning: false,
    });
    const line2 = JSON.stringify({
      level: 40,
      event: 'gtfs_schedule_expired',
      validTo: '2026-12-29',
    });

    parser.push(line1.slice(0, 20));
    parser.push(`${line1.slice(20)}\nnie-json\n${line2}\n`);

    expect(events[0]).toEqual({
      type: 'rt_live_match',
      stats: { matched: 434, total: 434, ratio: 1, percent: 100, lowMatchWarning: false },
    });
    expect(events[1]).toBeNull();
    expect(events[2]).toEqual({ type: 'gtfs_schedule_expired', validTo: '2026-12-29' });
  });

  it('informuje dokładnie raz po minięciu daty ważności w Warszawie bez zatrzymywania serwera', () => {
    const clock = createManualClock(Date.parse('2026-12-29T22:59:00Z')); // 23:59 w Warszawie
    const messages: string[] = [];

    const watcher = createScheduleValidityWatcher({
      validToIso: '2026-12-29',
      clock,
      onExpired: (msg) => messages.push(msg),
    });

    expect(watcher.checkNow()).toBe(false);
    expect(messages).toHaveLength(0);

    // 00:01 w Warszawie (23:01 UTC) -> wygasło
    clock.set(Date.parse('2026-12-29T23:01:00Z'));
    expect(watcher.checkNow()).toBe(true);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('2026-12-29');
    expect(messages[0]).toContain('--live');

    // Kolejne sprawdzenie nie powtarza ostrzeżenia
    expect(watcher.checkNow()).toBe(true);
    expect(messages).toHaveLength(1);
    watcher.stop();
  });
});

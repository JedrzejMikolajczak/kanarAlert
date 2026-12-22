import { loadGtfsImportConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from './import';

async function main(): Promise<void> {
  const startNs = process.hrtime.bigint();
  const config = loadGtfsImportConfig();

  const db = openDatabase(config.dbPath);
  try {
    runMigrations(db);
    const summary = await importGtfsFromZip(db, config.gtfsZip);
    const elapsedMs = Number((process.hrtime.bigint() - startNs) / 1_000_000n);

    console.log(
      [
        `Import GTFS zakończony w ${elapsedMs} ms`,
        `  Archiwum: ${config.gtfsZip}`,
        `  Baza: ${config.dbPath}`,
        `  Zakres dat: ${summary.validFrom} .. ${summary.validTo} (updatedAt: ${summary.updatedAt})`,
        `  Wiersze: agency=${summary.counts.agency}, calendar=${summary.counts.calendar}, calendar_dates=${summary.counts.calendarDates}, feed_info=${summary.counts.feedInfo}, routes=${summary.counts.routes}, stops=${summary.counts.stops}, stop_groups=${summary.counts.stopGroups}, trips=${summary.counts.trips}, stop_times=${summary.counts.stopTimes}, shapes=${summary.counts.shapes}, transfers=${summary.counts.transfers}`,
      ].join('\n'),
    );
  } finally {
    db.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Błąd importu GTFS: ${message}`);
  process.exitCode = 1;
});

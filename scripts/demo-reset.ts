import { loadDemoResetConfig } from '../apps/api/src/config';
import { openDatabase, resetDemoData, runMigrations } from '../apps/api/src/db';

async function main(): Promise<void> {
  const startNs = process.hrtime.bigint();
  const config = loadDemoResetConfig();

  if (!config.demoMode) {
    throw new Error('Reset danych demo jest zablokowany przy DEMO_MODE=0.');
  }

  const db = openDatabase(config.dbPath);
  try {
    runMigrations(db);
    const result = await resetDemoData(db, {
      demoMode: config.demoMode,
      demoNow: config.demoNow,
      seedPassword: config.seedPassword,
      termsVersion: config.termsVersion,
    });
    const elapsedMs = Number((process.hrtime.bigint() - startNs) / 1_000_000n);

    console.log(
      [
        `Reset danych demo zakończony w ${elapsedMs} ms`,
        `  Baza: ${config.dbPath}`,
        `  Czas bazowy (DEMO_NOW): ${config.demoNow}`,
        `  Załadowano: users=${result.usersCount}, incidents=${result.incidentsCount}, votes=${result.votesCount}`,
      ].join('\n'),
    );
  } finally {
    db.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Błąd resetu demo: ${message}`);
  process.exitCode = 1;
});

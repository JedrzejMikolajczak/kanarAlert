import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { createClock } from './clock';
import { loadConfig } from './config';
import { openDatabase, hasGtfsData, resetDemoData, runMigrations } from './db';
import { warmupPlanner } from './planner/route';
import { createRtDelayService, type RtLogger } from './rt';

const config = loadConfig();
const db = openDatabase(config.dbPath);
runMigrations(db);
const clock = createClock(config);

let appRef: FastifyInstance | null = null;
const rtLogger: RtLogger = {
  warn(obj, msg) {
    appRef?.log.warn(obj, msg);
  },
  info(obj, msg) {
    appRef?.log.info(obj, msg);
  },
};

const rtService = createRtDelayService({
  mode: config.rtMode,
  url: config.gtfsRtUrl,
  logger: rtLogger,
});

const app = buildApp({
  config,
  clock,
  db,
  getDelay: config.rtMode === 'off' ? undefined : rtService.getDelay,
  rtProvider: config.rtMode === 'off' ? undefined : rtService,
});
appRef = app;

app.addHook('onClose', async () => {
  rtService.stop();
});

const shutdown = async () => {
  rtService.stop();
  try {
    await app.close();
  } finally {
    db.close();
  }
  process.exit(0);
};

process.once('SIGINT', () => {
  void shutdown();
});
process.once('SIGTERM', () => {
  void shutdown();
});

async function start(): Promise<void> {
  if (config.demoMode) {
    if (!hasGtfsData(db)) {
      app.log.warn(
        'Brak zaimportowanych danych GTFS w bazie — pomijam automatyczny reset demo. Uruchom: npm run gtfs:import',
      );
    } else {
      const result = await resetDemoData(db, {
        demoMode: config.demoMode,
        demoNow: config.demoNow,
        seedPassword: config.seedPassword,
        termsVersion: config.termsVersion,
      });
      app.log.info(
        {
          users: result.usersCount,
          incidents: result.incidentsCount,
          votes: result.votesCount,
        },
        'Automatyczny reset danych demo zakończony',
      );
    }
  }

  rtService.start();
  await warmupPlanner(app);
  await app.listen({ host: '0.0.0.0', port: config.port });
}

start().catch((err: unknown) => {
  rtService.stop();
  app.log.error(err);
  db.close();
  process.exit(1);
});

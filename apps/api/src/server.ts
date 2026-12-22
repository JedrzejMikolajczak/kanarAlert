import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { createClock } from './clock';
import { loadConfig } from './config';
import { openDatabase, runMigrations } from './db';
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

rtService.start();

warmupPlanner(app)
  .then(() => app.listen({ host: '0.0.0.0', port: config.port }))
  .catch((err: unknown) => {
    rtService.stop();
    app.log.error(err);
    db.close();
    process.exit(1);
  });

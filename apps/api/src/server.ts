import { buildApp } from './app';
import { createClock } from './clock';
import { loadConfig } from './config';
import { openDatabase, runMigrations } from './db';

const config = loadConfig();
const db = openDatabase(config.dbPath);
runMigrations(db);
const clock = createClock(config);

const app = buildApp({ config, clock, db });

const shutdown = async () => {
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

app.listen({ host: '0.0.0.0', port: config.port }).catch((err: unknown) => {
  app.log.error(err);
  db.close();
  process.exit(1);
});

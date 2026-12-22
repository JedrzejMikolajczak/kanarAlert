import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export { DEMO_LOCATION, FALLBACK_GTFS_META, getGtfsMeta } from './gtfsMeta';
export { DEFAULT_MIGRATIONS_DIR, runMigrations } from './migrate';

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  return db;
}

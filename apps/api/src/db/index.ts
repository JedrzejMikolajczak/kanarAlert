import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export { DEMO_LOCATION, FALLBACK_GTFS_META, getGtfsMeta } from './gtfsMeta';
export {
  ensureLiveAccounts,
  type EnsureLiveAccountsOptions,
  type EnsureLiveAccountsResult,
} from './liveAccounts';
export { DEFAULT_MIGRATIONS_DIR, runMigrations } from './migrate';
export {
  DEMO_INCIDENT_SPECS,
  DEMO_USERS,
  DEMO_USER_IDS,
  MissingGtfsDataError,
  SEED_PASSWORD_MAX_LENGTH,
  SEED_PASSWORD_MIN_LENGTH,
  STEP7_EXTEND_INCIDENT_ID,
  STEP8_INCIDENT_ID,
  hasGtfsData,
  resetDemoData,
  type DemoIncidentSpec,
  type DemoUserKey,
  type DemoUserSpec,
  type DemoVoteSpec,
  type ResetDemoDataOptions,
  type ResetDemoDataResult,
} from './seed';

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  return db;
}

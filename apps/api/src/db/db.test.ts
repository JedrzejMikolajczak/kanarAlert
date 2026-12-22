import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from './index';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-db-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('SQLite database and migrations', () => {
  it('enables foreign_keys and WAL mode on file database', () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'nested', 'test.sqlite');
    const db = openDatabase(dbPath);
    try {
      const fk = db.pragma('foreign_keys', { simple: true });
      const journal = db.pragma('journal_mode', { simple: true });
      expect(fk).toBe(1);
      expect(String(journal).toLowerCase()).toBe('wal');
    } finally {
      db.close();
    }
  });

  it('applies 001_init.sql and 002_gtfs.sql, creates required tables and indexes, and is idempotent', () => {
    const db = openDatabase(':memory:');
    try {
      const firstRun = runMigrations(db);
      expect(firstRun).toEqual(['001_init.sql', '002_gtfs.sql']);

      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all() as Array<{ name: string }>
      ).map((r) => r.name);
      expect(tables).toContain('users');
      expect(tables).toContain('incidents');
      expect(tables).toContain('votes');
      expect(tables).toContain('schema_migrations');
      expect(tables).toContain('gtfs_meta');
      expect(tables).toContain('gtfs_stops');
      expect(tables).toContain('gtfs_stop_groups');
      expect(tables).toContain('gtfs_stop_times');

      const indexes = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
          .all() as Array<{ name: string }>
      ).map((r) => r.name);
      expect(indexes).toContain('incidents_active');
      expect(indexes).toContain('incidents_user');

      // Drugi start niczego nie zmienia
      const secondRun = runMigrations(db);
      expect(secondRun).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('enforces foreign keys on incidents table', () => {
    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const insert = db.prepare(`
        INSERT INTO incidents (
          id, user_id, category, line, stop_group_id, stop_name,
          lat, lon, status, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      expect(() =>
        insert.run(
          'inc-1',
          'missing-user',
          'ticket_control',
          '5',
          'stop-1',
          'Rondo Kaponiera',
          52.4077,
          16.9126,
          'active',
          1000,
          2000,
        ),
      ).toThrow(/FOREIGN KEY/i);
    } finally {
      db.close();
    }
  });

  it('rolls back a failing migration in a transaction', () => {
    const dir = createTempDir();
    fs.writeFileSync(
      path.join(dir, '001_bad.sql'),
      'CREATE TABLE partial_table (id TEXT PRIMARY KEY); INVALID SQL HERE;',
      'utf8',
    );

    const db = openDatabase(':memory:');
    try {
      expect(() => runMigrations(db, dir)).toThrow();
      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partial_table'")
          .all() as Array<{ name: string }>
      ).map((r) => r.name);
      expect(tables).toEqual([]);
    } finally {
      db.close();
    }
  });
});

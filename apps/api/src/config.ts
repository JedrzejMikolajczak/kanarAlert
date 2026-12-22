import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IsoDateTimeSchema } from '@kanaralert/shared';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '../../..');

export const DEFAULT_TERMS_VERSION = '2026-12-demo-1';

const RtModeSchema = z.enum(['simulated', 'live', 'off']);
export type RtMode = z.infer<typeof RtModeSchema>;

const RawEnvSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  DB_PATH: z.string().trim().min(1).default('./data/kanaralert.sqlite'),
  JWT_SECRET: z.string().trim().min(1),
  DEMO_MODE: z.enum(['0', '1']).default('1'),
  DEMO_NOW: IsoDateTimeSchema.default('2026-12-16T15:30:00+01:00'),
  GTFS_ZIP: z.string().trim().min(1).default('./data/gtfs/20261215_20261223.zip'),
  RT_MODE: RtModeSchema.default('simulated'),
  SEED_PASSWORD: z.string().optional(),
  TERMS_VERSION: z.string().trim().min(1).default(DEFAULT_TERMS_VERSION),
});

export interface AppConfig {
  port: number;
  dbPath: string;
  jwtSecret: string;
  demoMode: boolean;
  demoNow: string;
  gtfsZip: string;
  rtMode: RtMode;
  seedPassword: string | undefined;
  termsVersion: string;
}

export interface LoadConfigOptions {
  loadEnvFile?: boolean;
  rootDir?: string;
}

function resolveRepoPath(rootDir: string, targetPath: string): string {
  if (targetPath === ':memory:') {
    return targetPath;
  }
  return path.isAbsolute(targetPath) ? targetPath : path.resolve(rootDir, targetPath);
}

export interface GtfsImportConfig {
  dbPath: string;
  gtfsZip: string;
}

const GtfsImportEnvSchema = z.object({
  DB_PATH: z.string().trim().min(1).default('./data/kanaralert.sqlite'),
  GTFS_ZIP: z.string().trim().min(1).default('./data/gtfs/20261215_20261223.zip'),
});

export function loadGtfsImportConfig(
  env?: NodeJS.ProcessEnv,
  options: LoadConfigOptions = {},
): GtfsImportConfig {
  const rootDir = options.rootDir ?? REPO_ROOT;

  if (env === undefined && options.loadEnvFile !== false) {
    const envPath = path.join(rootDir, '.env');
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, quiet: true });
    }
  }

  const sourceEnv = env ?? process.env;
  const parsed = GtfsImportEnvSchema.safeParse({
    DB_PATH: sourceEnv.DB_PATH === '' ? undefined : sourceEnv.DB_PATH,
    GTFS_ZIP: sourceEnv.GTFS_ZIP === '' ? undefined : sourceEnv.GTFS_ZIP,
  });

  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Nieprawidłowa konfiguracja importu GTFS: ${fields}`);
  }

  return {
    dbPath: resolveRepoPath(rootDir, parsed.data.DB_PATH),
    gtfsZip: resolveRepoPath(rootDir, parsed.data.GTFS_ZIP),
  };
}

export function loadConfig(env?: NodeJS.ProcessEnv, options: LoadConfigOptions = {}): AppConfig {
  const rootDir = options.rootDir ?? REPO_ROOT;

  if (env === undefined && options.loadEnvFile !== false) {
    const envPath = path.join(rootDir, '.env');
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, quiet: true });
    }
  }

  const sourceEnv = env ?? process.env;

  if (!sourceEnv.JWT_SECRET || sourceEnv.JWT_SECRET.trim().length === 0) {
    throw new Error(
      'Brak zmiennej środowiskowej JWT_SECRET. Wygeneruj ją poleceniem: ' +
        "node -e \"console.log(require('node:crypto').randomBytes(32).toString('hex'))\" " +
        'i zapisz w pliku .env w katalogu głównym repozytorium.',
    );
  }

  const parsed = RawEnvSchema.safeParse({
    PORT: sourceEnv.PORT === '' ? undefined : sourceEnv.PORT,
    DB_PATH: sourceEnv.DB_PATH === '' ? undefined : sourceEnv.DB_PATH,
    JWT_SECRET: sourceEnv.JWT_SECRET,
    DEMO_MODE: sourceEnv.DEMO_MODE === '' ? undefined : sourceEnv.DEMO_MODE,
    DEMO_NOW: sourceEnv.DEMO_NOW === '' ? undefined : sourceEnv.DEMO_NOW,
    GTFS_ZIP: sourceEnv.GTFS_ZIP === '' ? undefined : sourceEnv.GTFS_ZIP,
    RT_MODE: sourceEnv.RT_MODE === '' ? undefined : sourceEnv.RT_MODE,
    SEED_PASSWORD: sourceEnv.SEED_PASSWORD,
    TERMS_VERSION: sourceEnv.TERMS_VERSION === '' ? undefined : sourceEnv.TERMS_VERSION,
  });

  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Nieprawidłowa konfiguracja środowiska: ${fields}`);
  }

  const data = parsed.data;

  return {
    port: data.PORT,
    dbPath: resolveRepoPath(rootDir, data.DB_PATH),
    jwtSecret: data.JWT_SECRET,
    demoMode: data.DEMO_MODE === '1',
    demoNow: data.DEMO_NOW,
    gtfsZip: resolveRepoPath(rootDir, data.GTFS_ZIP),
    rtMode: data.RT_MODE,
    seedPassword:
      data.SEED_PASSWORD && data.SEED_PASSWORD.length > 0 ? data.SEED_PASSWORD : undefined,
    termsVersion: data.TERMS_VERSION,
  };
}

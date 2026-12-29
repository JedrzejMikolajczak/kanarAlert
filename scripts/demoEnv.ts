import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_DB_PATH = './data/kanaralert.sqlite';
export const DEFAULT_GTFS_ZIP = './data/gtfs/20261215_20261223.zip';
export const SEED_PASSWORD_MIN_LENGTH = 8;
export const SEED_PASSWORD_MAX_LENGTH = 128;

export function checkNodeModulesInstalled(
  rootDir: string,
  options: { readonly admin: boolean },
): string | null {
  const requiredPaths = [
    'node_modules',
    'node_modules/tsx',
    'node_modules/expo',
    'node_modules/better-sqlite3',
  ];
  if (options.admin) {
    requiredPaths.push('node_modules/vite');
  }

  for (const relPath of requiredPaths) {
    if (!fs.existsSync(path.join(rootDir, relPath))) {
      return 'Brak zainstalowanych zależności w katalogu node_modules. Uruchom najpierw: npm ci';
    }
  }
  return null;
}

const READABLE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export interface ResolvedDemoEnv {
  readonly port: number | undefined;
  readonly dbPath: string;
  readonly gtfsZip: string;
  readonly demoMode: boolean;
  readonly rtMode: 'simulated' | 'live' | 'off';
}

export interface InvalidEnvField {
  readonly name: string;
  readonly reason: string;
}

export type InspectEnvResult =
  | {
      readonly ok: true;
      readonly resolved: ResolvedDemoEnv;
    }
  | {
      readonly ok: false;
      readonly missing: readonly string[];
      readonly invalid: readonly InvalidEnvField[];
    };

export function generateDemoSecret(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function generateReadableDemoPassword(randomLength = 8): string {
  const bytes = crypto.randomBytes(randomLength);
  let suffix = '';
  for (let i = 0; i < randomLength; i += 1) {
    suffix += READABLE_ALPHABET[bytes[i]! % READABLE_ALPHABET.length];
  }
  return `kanar-${suffix}`;
}

export function parseDotEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }

    const line = trimmed.startsWith('export ') ? trimmed.slice('export '.length).trim() : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      const commentIndex = value.search(/\s+#/);
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trim();
      }
    }

    result[key] = value;
  }

  return result;
}

export function buildInitialEnvContent(
  exampleContent: string,
  secrets: { readonly jwtSecret: string; readonly seedPassword: string },
): string {
  const lineEnding = exampleContent.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingNewline = exampleContent.endsWith('\n');
  const lines = exampleContent.replace(/\r?\n$/, '').split(/\r?\n/);

  let replacedJwt = false;
  let replacedSeed = false;

  const updated = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('JWT_SECRET=')) {
      replacedJwt = true;
      return `JWT_SECRET=${secrets.jwtSecret}`;
    }
    if (trimmed.startsWith('SEED_PASSWORD=')) {
      replacedSeed = true;
      return `SEED_PASSWORD=${secrets.seedPassword}`;
    }
    return line;
  });

  if (!replacedJwt) {
    updated.push(`JWT_SECRET=${secrets.jwtSecret}`);
  }
  if (!replacedSeed) {
    updated.push(`SEED_PASSWORD=${secrets.seedPassword}`);
  }

  return updated.join(lineEnding) + (hadTrailingNewline ? lineEnding : '\n');
}

function getMergedValue(
  key: string,
  fileEnv: Readonly<Record<string, string>>,
  processEnv: NodeJS.ProcessEnv,
): string | undefined {
  if (processEnv[key] !== undefined) {
    return processEnv[key];
  }
  return fileEnv[key];
}

export function resolveRepoPath(rootDir: string, targetPath: string): string {
  if (targetPath === ':memory:') {
    return targetPath;
  }
  return path.isAbsolute(targetPath) ? targetPath : path.resolve(rootDir, targetPath);
}

export function inspectEnvConfig(
  fileEnv: Readonly<Record<string, string>>,
  processEnv: NodeJS.ProcessEnv = {},
  rootDir = process.cwd(),
  options: { readonly requireSeedPassword?: boolean } = {},
): InspectEnvResult {
  const missing: string[] = [];
  const invalid: InvalidEnvField[] = [];

  const rawDemoMode = getMergedValue('DEMO_MODE', fileEnv, processEnv)?.trim();
  let demoMode = true;
  if (rawDemoMode !== undefined && rawDemoMode !== '') {
    if (rawDemoMode === '1') {
      demoMode = true;
    } else if (rawDemoMode === '0') {
      demoMode = false;
    } else {
      invalid.push({ name: 'DEMO_MODE', reason: 'dozwolone wartości to 1 lub 0' });
    }
  }

  const rawJwt = getMergedValue('JWT_SECRET', fileEnv, processEnv)?.trim();
  if (!rawJwt) {
    missing.push('JWT_SECRET');
  }

  const rawSeedPassword = getMergedValue('SEED_PASSWORD', fileEnv, processEnv);
  const mustHaveSeedPassword = options.requireSeedPassword ?? demoMode;
  if (mustHaveSeedPassword) {
    if (!rawSeedPassword || rawSeedPassword.length === 0) {
      missing.push('SEED_PASSWORD');
    } else if (
      rawSeedPassword.length < SEED_PASSWORD_MIN_LENGTH ||
      rawSeedPassword.length > SEED_PASSWORD_MAX_LENGTH
    ) {
      invalid.push({
        name: 'SEED_PASSWORD',
        reason: `wymagana długość od ${SEED_PASSWORD_MIN_LENGTH} do ${SEED_PASSWORD_MAX_LENGTH} znaków`,
      });
    }
  } else if (
    rawSeedPassword !== undefined &&
    rawSeedPassword.length > 0 &&
    (rawSeedPassword.length < SEED_PASSWORD_MIN_LENGTH ||
      rawSeedPassword.length > SEED_PASSWORD_MAX_LENGTH)
  ) {
    invalid.push({
      name: 'SEED_PASSWORD',
      reason: `wymagana długość od ${SEED_PASSWORD_MIN_LENGTH} do ${SEED_PASSWORD_MAX_LENGTH} znaków`,
    });
  }

  const rawPort = getMergedValue('PORT', fileEnv, processEnv)?.trim();
  let port: number | undefined;
  if (rawPort !== undefined && rawPort !== '') {
    if (!/^\d+$/.test(rawPort)) {
      invalid.push({ name: 'PORT', reason: 'wymagany numer portu od 1 do 65535' });
    } else {
      const parsedPort = Number(rawPort);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        invalid.push({ name: 'PORT', reason: 'wymagany numer portu od 1 do 65535' });
      } else {
        port = parsedPort;
      }
    }
  }

  const rawRtMode = getMergedValue('RT_MODE', fileEnv, processEnv)?.trim();
  let rtMode: 'simulated' | 'live' | 'off' = demoMode ? 'simulated' : 'off';
  if (rawRtMode !== undefined && rawRtMode !== '') {
    if (rawRtMode === 'simulated' || rawRtMode === 'live' || rawRtMode === 'off') {
      rtMode = rawRtMode;
    } else {
      invalid.push({ name: 'RT_MODE', reason: 'dozwolone wartości to simulated, live lub off' });
    }
  }
  if (!demoMode && rtMode === 'simulated') {
    invalid.push({
      name: 'RT_MODE',
      reason: 'tryb "simulated" nie działa przy DEMO_MODE=0 (użyj "live" lub "off")',
    });
  }

  const rawGtfsRtUrl = getMergedValue('GTFS_RT_URL', fileEnv, processEnv)?.trim();
  if (rawGtfsRtUrl !== undefined && rawGtfsRtUrl !== '') {
    let validUrl: boolean;
    try {
      const parsedUrl = new URL(rawGtfsRtUrl);
      validUrl = parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';
    } catch {
      validUrl = false;
    }
    if (!validUrl) {
      invalid.push({ name: 'GTFS_RT_URL', reason: 'wymagany poprawny adres http:// lub https://' });
    }
  }

  const rawDbPath = getMergedValue('DB_PATH', fileEnv, processEnv)?.trim() || DEFAULT_DB_PATH;
  const rawGtfsZip = getMergedValue('GTFS_ZIP', fileEnv, processEnv)?.trim() || DEFAULT_GTFS_ZIP;

  if (missing.length > 0 || invalid.length > 0) {
    return { ok: false, missing, invalid };
  }

  return {
    ok: true,
    resolved: {
      port,
      dbPath: resolveRepoPath(rootDir, rawDbPath),
      gtfsZip: resolveRepoPath(rootDir, rawGtfsZip),
      demoMode,
      rtMode,
    },
  };
}

export function formatEnvConfigError(
  result: Extract<InspectEnvResult, { ok: false }>,
  envPath: string,
): string {
  const lines: string[] = [
    `Nieprawidłowa lub niepełna konfiguracja w istniejącym pliku ${envPath}.`,
    'Plik .env nie został zmodyfikowany.',
  ];

  if (result.missing.length > 0) {
    lines.push(`Brakujące wymagane zmienne: ${result.missing.join(', ')}.`);
  }

  for (const field of result.invalid) {
    lines.push(`Nieprawidłowa zmienna ${field.name}: ${field.reason}.`);
  }

  lines.push('Uzupełnij brakujące wartości w pliku .env (wzór znajdziesz w .env.example).');
  return lines.join('\n');
}

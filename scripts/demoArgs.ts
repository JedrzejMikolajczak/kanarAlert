import { isUsableHostIpv4 } from './demoNetwork';

export const DEFAULT_API_PORT = 3000;
export const DEFAULT_APP_PORT = 8081;
export const DEFAULT_ADMIN_PORT = 5173;

export interface DemoCliOptions {
  readonly admin: boolean;
  readonly live: boolean;
  readonly help: boolean;
  readonly ip: string | undefined;
  readonly apiPort: number | undefined;
  readonly appPort: number | undefined;
  readonly adminPort: number | undefined;
}

export interface ResolvedDemoPorts {
  readonly apiPort: number;
  readonly appPort: number;
  readonly adminPort: number;
}

export function parsePortValue(raw: string, flagName: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Nieprawidłowa wartość opcji ${flagName}: "${raw}". Podaj numer portu od 1 do 65535.`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(
      `Nieprawidłowa wartość opcji ${flagName}: "${raw}". Podaj numer portu od 1 do 65535.`,
    );
  }
  return parsed;
}

function readOptionValue(
  argv: readonly string[],
  index: number,
  flagName: string,
  inlineValue: string | undefined,
): { value: string; nextIndex: number } {
  if (inlineValue !== undefined) {
    if (inlineValue.trim().length === 0) {
      throw new Error(`Opcja ${flagName} wymaga wartości.`);
    }
    return { value: inlineValue, nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('-')) {
    throw new Error(`Opcja ${flagName} wymaga wartości.`);
  }
  return { value: next, nextIndex: index + 1 };
}

function parseOptionalPortEnv(raw: string | undefined, envName: string): number | undefined {
  if (raw === undefined || raw.trim() === '') {
    return undefined;
  }
  return parsePortValue(raw, envName);
}

export function parseDemoArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = {},
): DemoCliOptions {
  let admin = env.npm_config_admin === 'true';
  let live = env.npm_config_live === 'true';
  let help = false;
  let ip: string | undefined;
  let apiPort = parseOptionalPortEnv(env.npm_config_api_port, '--api-port');
  let appPort = parseOptionalPortEnv(env.npm_config_app_port, '--app-port');
  let adminPort = parseOptionalPortEnv(env.npm_config_admin_port, '--admin-port');

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    const eqIdx = token.indexOf('=');
    const flag = eqIdx === -1 ? token : token.slice(0, eqIdx);
    const inlineValue = eqIdx === -1 ? undefined : token.slice(eqIdx + 1);

    if (flag === '--admin') {
      if (inlineValue !== undefined) {
        throw new Error('Opcja --admin nie przyjmuje wartości.');
      }
      admin = true;
      continue;
    }

    if (flag === '--live') {
      if (inlineValue !== undefined) {
        throw new Error('Opcja --live nie przyjmuje wartości.');
      }
      live = true;
      continue;
    }

    if (flag === '--help' || flag === '-h') {
      help = true;
      continue;
    }

    if (flag === '--ip') {
      const { value, nextIndex } = readOptionValue(argv, i, '--ip', inlineValue);
      const trimmedIp = value.trim();
      if (!isUsableHostIpv4(trimmedIp)) {
        throw new Error(
          `Nieprawidłowy adres IPv4 w opcji --ip: "${value}". ` +
            'Podaj poprawny adres, np. --ip 192.168.1.42 (bez http:// i bez numeru portu).',
        );
      }
      ip = trimmedIp;
      i = nextIndex;
      continue;
    }

    if (flag === '--api-port') {
      const { value, nextIndex } = readOptionValue(argv, i, '--api-port', inlineValue);
      apiPort = parsePortValue(value, '--api-port');
      i = nextIndex;
      continue;
    }

    if (flag === '--app-port') {
      const { value, nextIndex } = readOptionValue(argv, i, '--app-port', inlineValue);
      appPort = parsePortValue(value, '--app-port');
      i = nextIndex;
      continue;
    }

    if (flag === '--admin-port') {
      const { value, nextIndex } = readOptionValue(argv, i, '--admin-port', inlineValue);
      adminPort = parsePortValue(value, '--admin-port');
      i = nextIndex;
      continue;
    }

    throw new Error(
      `Nieznana opcja: "${token}". Uruchom "npm run demo -- --help", aby zobaczyć dostępne opcje.`,
    );
  }

  return {
    admin,
    live,
    help,
    ip,
    apiPort,
    appPort,
    adminPort,
  };
}

export function resolveDemoPorts(input: {
  cli: DemoCliOptions;
  envApiPort: number | undefined;
  processEnv?: NodeJS.ProcessEnv;
}): ResolvedDemoPorts {
  const procEnv = input.processEnv ?? {};

  const apiPort =
    input.cli.apiPort ??
    parseOptionalPortEnv(procEnv.DEMO_API_PORT, 'DEMO_API_PORT') ??
    input.envApiPort ??
    DEFAULT_API_PORT;

  const appPort =
    input.cli.appPort ??
    parseOptionalPortEnv(procEnv.DEMO_APP_PORT, 'DEMO_APP_PORT') ??
    DEFAULT_APP_PORT;

  const adminPort =
    input.cli.adminPort ??
    parseOptionalPortEnv(procEnv.DEMO_ADMIN_PORT, 'DEMO_ADMIN_PORT') ??
    DEFAULT_ADMIN_PORT;

  if (apiPort === appPort) {
    throw new Error(
      `Port API (${apiPort}) i port aplikacji Expo (${appPort}) nie mogą być takie same.`,
    );
  }

  if (input.cli.admin) {
    if (adminPort === apiPort) {
      throw new Error(
        `Port panelu moderatora (${adminPort}) i port API (${apiPort}) nie mogą być takie same.`,
      );
    }
    if (adminPort === appPort) {
      throw new Error(
        `Port panelu moderatora (${adminPort}) i port aplikacji Expo (${appPort}) nie mogą być takie same.`,
      );
    }
  }

  return { apiPort, appPort, adminPort };
}

export function formatDemoHelp(): string {
  return [
    'Użycie: npm run demo [-- <opcje>]',
    '',
    'Uruchamia jednym poleceniem API KanarAlert oraz aplikację mobilną (Expo z kodem QR).',
    'Automatycznie wykrywa adres IP w sieci lokalnej, tworzy brakujący .env i importuje GTFS.',
    '',
    'Opcje:',
    '  --live                 uruchamia tryb live na prawdziwych danych ZTM (osobna baza data/live.sqlite)',
    '  --admin                uruchamia dodatkowo panel moderatora (Vite)',
    '  --ip <adres>           ręczny adres IPv4 laptopa w sieci lokalnej (np. 192.168.1.42)',
    `  --api-port <port>      port serwera API (domyślnie PORT z .env lub ${DEFAULT_API_PORT})`,
    `  --app-port <port>      port serwera Expo / Metro (domyślnie ${DEFAULT_APP_PORT})`,
    `  --admin-port <port>    port panelu moderatora przy --admin (domyślnie ${DEFAULT_ADMIN_PORT})`,
    '  -h, --help             wyświetla tę pomoc',
    '',
    'Przykłady:',
    '  npm run demo',
    '  npm run demo -- --admin',
    '  npm run demo -- --live',
    '  npm run demo -- --live --admin',
    '  npm run demo -- --ip 192.168.1.42 --api-port 3001 --app-port 8082',
  ].join('\n');
}

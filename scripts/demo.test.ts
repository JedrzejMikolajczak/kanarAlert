import fs from 'node:fs';
import os, { type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ADMIN_PORT,
  DEFAULT_API_PORT,
  DEFAULT_APP_PORT,
  formatDemoHelp,
  parseDemoArgs,
  resolveDemoPorts,
} from './demoArgs';
import {
  buildInitialEnvContent,
  checkNodeModulesInstalled,
  formatEnvConfigError,
  generateDemoSecret,
  generateReadableDemoPassword,
  inspectEnvConfig,
  parseDotEnv,
} from './demoEnv';
import {
  isIgnoredInterfaceName,
  isPrivateRfc1918Ipv4,
  isUsableHostIpv4,
  isValidIpv4,
  selectLanIp,
  type NetworkInterfacesMap,
} from './demoNetwork';
import {
  collectDescendantPids,
  formatBusyPortError,
  formatDemoSummary,
  parsePsOutput,
} from './demoProcess';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function makeIface(
  address: string,
  overrides: Partial<{ family: 'IPv4' | 'IPv6'; internal: boolean }> = {},
): NetworkInterfaceInfo {
  if (overrides.family === 'IPv6') {
    return {
      address,
      netmask: 'ffff:ffff:ffff:ffff::',
      family: 'IPv6',
      mac: '00:11:22:33:44:55',
      internal: overrides.internal ?? false,
      cidr: `${address}/64`,
      scopeid: 0,
    };
  }
  return {
    address,
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:11:22:33:44:55',
    internal: overrides.internal ?? false,
    cidr: `${address}/24`,
  };
}

describe('demoNetwork', () => {
  it('waliduje adresy IPv4 i odrzuca błędne lub bezużyteczne', () => {
    expect(isValidIpv4('192.168.1.44')).toBe(true);
    expect(isValidIpv4('10.0.0.1')).toBe(true);
    expect(isValidIpv4('172.20.10.2')).toBe(true);
    expect(isValidIpv4('0.0.0.0')).toBe(true);

    expect(isValidIpv4('192.168.1')).toBe(false);
    expect(isValidIpv4('192.168.1.256')).toBe(false);
    expect(isValidIpv4('192.168.01.1')).toBe(false);
    expect(isValidIpv4('http://192.168.1.1')).toBe(false);
    expect(isValidIpv4('localhost')).toBe(false);

    expect(isUsableHostIpv4('0.0.0.0')).toBe(false);
    expect(isUsableHostIpv4('255.255.255.255')).toBe(false);
    expect(isUsableHostIpv4('192.168.1.44')).toBe(true);
  });

  it('rozpoznaje prywatne adresy RFC1918 i pomija VPN/mostki', () => {
    expect(isPrivateRfc1918Ipv4('192.168.0.10')).toBe(true);
    expect(isPrivateRfc1918Ipv4('10.20.30.40')).toBe(true);
    expect(isPrivateRfc1918Ipv4('172.16.0.1')).toBe(true);
    expect(isPrivateRfc1918Ipv4('172.31.255.254')).toBe(true);
    expect(isPrivateRfc1918Ipv4('172.32.0.1')).toBe(false);
    expect(isPrivateRfc1918Ipv4('100.64.0.1')).toBe(false);

    for (const ignored of [
      'utun0',
      'utun4',
      'bridge0',
      'bridge100',
      'awdl0',
      'llw0',
      'vmnet1',
      'vmnet8',
      'docker0',
      'tailscale0',
      'wg0',
      'lo0',
    ]) {
      expect(isIgnoredInterfaceName(ignored)).toBe(true);
    }

    for (const allowed of ['en0', 'en1', 'wlan0', 'wlp2s0', 'eth0', 'Wi-Fi']) {
      expect(isIgnoredInterfaceName(allowed)).toBe(false);
    }
  });

  it('wybiera pierwszy sensowny adres IPv4 i zwraca pozostałych kandydatów', () => {
    const interfaces: NetworkInterfacesMap = {
      lo0: [makeIface('127.0.0.1', { internal: true })],
      utun3: [makeIface('10.8.0.2')],
      bridge100: [makeIface('192.168.64.1')],
      awdl0: [makeIface('fe80::1', { family: 'IPv6' })],
      llw0: [makeIface('fe80::2', { family: 'IPv6' })],
      vmnet8: [makeIface('172.16.200.1')],
      en5: [makeIface('169.254.12.34')],
      en2: [makeIface('100.64.10.20')],
      en1: [makeIface('172.20.10.3')],
      en0: [makeIface('fe80::abc', { family: 'IPv6' }), makeIface('192.168.1.44')],
    };

    const result = selectLanIp(interfaces);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.selected).toEqual({ interfaceName: 'en0', address: '192.168.1.44' });
      expect(result.alternatives).toEqual([
        { interfaceName: 'en1', address: '172.20.10.3' },
        { interfaceName: 'en2', address: '100.64.10.20' },
      ]);
    }
  });

  it('zwraca czytelny komunikat po polsku przy braku sieci', () => {
    const offline: NetworkInterfacesMap = {
      lo0: [makeIface('127.0.0.1', { internal: true })],
      utun0: [makeIface('10.8.0.5')],
      en0: [makeIface('fe80::1', { family: 'IPv6' }), makeIface('169.254.1.2')],
    };

    const result = selectLanIp(offline);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('Nie wykryto aktywnego adresu IPv4');
      expect(result.reason).toContain('--ip');
    }
  });
});

describe('demoArgs', () => {
  it('parsuje domyślne opcje i flagi CLI (w tym --live i --live --admin)', () => {
    expect(parseDemoArgs([])).toEqual({
      admin: false,
      live: false,
      help: false,
      ip: undefined,
      apiPort: undefined,
      appPort: undefined,
      adminPort: undefined,
    });

    expect(
      parseDemoArgs([
        '--admin',
        '--live',
        '--ip',
        '192.168.1.50',
        '--api-port=3929',
        '--app-port',
        '8929',
        '--admin-port=5929',
      ]),
    ).toEqual({
      admin: true,
      live: true,
      help: false,
      ip: '192.168.1.50',
      apiPort: 3929,
      appPort: 8929,
      adminPort: 5929,
    });

    expect(parseDemoArgs([], { npm_config_admin: 'true', npm_config_live: 'true' })).toMatchObject({
      admin: true,
      live: true,
    });
    expect(() => parseDemoArgs(['--live=1'])).toThrow(/nie przyjmuje wartości/);
    expect(parseDemoArgs(['-h']).help).toBe(true);
    expect(formatDemoHelp()).toContain('--admin');
    expect(formatDemoHelp()).toContain('--live');
  });

  it('odrzuca błędny adres --ip, nieznane opcje i złe porty', () => {
    expect(() => parseDemoArgs(['--ip', 'nie-adres'])).toThrow(/Nieprawidłowy adres IPv4/);
    expect(() => parseDemoArgs(['--ip=http://192.168.1.1:3000'])).toThrow(
      /Nieprawidłowy adres IPv4/,
    );
    expect(() => parseDemoArgs(['--ip', '0.0.0.0'])).toThrow(/Nieprawidłowy adres IPv4/);
    expect(() => parseDemoArgs(['--api-port', '70000'])).toThrow(/Nieprawidłowa wartość opcji/);
    expect(() => parseDemoArgs(['--app-port', 'abc'])).toThrow(/Nieprawidłowa wartość opcji/);
    expect(() => parseDemoArgs(['--unknown'])).toThrow(/Nieznana opcja/);
    expect(() => parseDemoArgs(['--ip'])).toThrow(/wymaga wartości/);
  });

  it('rozwiązuje porty z priorytetem CLI > env > .env > domyślne i wykrywa kolizje', () => {
    const cli = parseDemoArgs([]);
    expect(resolveDemoPorts({ cli, envApiPort: undefined })).toEqual({
      apiPort: DEFAULT_API_PORT,
      appPort: DEFAULT_APP_PORT,
      adminPort: DEFAULT_ADMIN_PORT,
    });

    expect(
      resolveDemoPorts({
        cli: parseDemoArgs(['--api-port', '3929']),
        envApiPort: 3100,
        processEnv: { DEMO_API_PORT: '3200', DEMO_APP_PORT: '8929' },
      }),
    ).toEqual({
      apiPort: 3929,
      appPort: 8929,
      adminPort: DEFAULT_ADMIN_PORT,
    });

    expect(() =>
      resolveDemoPorts({
        cli: parseDemoArgs(['--api-port', '4000', '--app-port', '4000']),
        envApiPort: undefined,
      }),
    ).toThrow(/nie mogą być takie same/);

    expect(() =>
      resolveDemoPorts({
        cli: parseDemoArgs(['--admin', '--api-port', '5173']),
        envApiPort: undefined,
      }),
    ).toThrow(/Port panelu moderatora/);
  });
});

describe('demoEnv', () => {
  it('parsuje .env i generuje nowy plik z .env.example bez wpisywania konkretnego IP', () => {
    const example = [
      '# komentarz',
      'PORT=3000',
      'JWT_SECRET=',
      'DEMO_MODE=1',
      'SEED_PASSWORD=',
      'EXPO_PUBLIC_API_URL=http://<IP-laptopa>:3000',
      '',
    ].join('\n');

    const secret = generateDemoSecret();
    const password = generateReadableDemoPassword();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(password).toMatch(/^kanar-[a-z0-9]{8}$/);

    const built = buildInitialEnvContent(example, { jwtSecret: secret, seedPassword: password });
    expect(built).toContain('# komentarz');
    expect(built).toContain(`JWT_SECRET=${secret}`);
    expect(built).toContain(`SEED_PASSWORD=${password}`);
    expect(built).toContain('EXPO_PUBLIC_API_URL=http://<IP-laptopa>:3000');

    const parsed = parseDotEnv(built);
    expect(parsed.JWT_SECRET).toBe(secret);
    expect(parsed.SEED_PASSWORD).toBe(password);
    expect(parsed.PORT).toBe('3000');
  });

  it('wykrywa brakujące i nieprawidłowe zmienne bez zmiany istniejącego .env', () => {
    const missingBoth = inspectEnvConfig({ DEMO_MODE: '1', JWT_SECRET: '', SEED_PASSWORD: '' });
    expect(missingBoth.ok).toBe(false);
    if (!missingBoth.ok) {
      expect(missingBoth.missing).toEqual(['JWT_SECRET', 'SEED_PASSWORD']);
      const msg = formatEnvConfigError(missingBoth, '/repo/.env');
      expect(msg).toContain('JWT_SECRET');
      expect(msg).toContain('SEED_PASSWORD');
      expect(msg).toContain('nie został zmodyfikowany');
    }

    const shortPass = inspectEnvConfig({
      DEMO_MODE: '1',
      JWT_SECRET: 'abc123',
      SEED_PASSWORD: 'short',
    });
    expect(shortPass.ok).toBe(false);
    if (!shortPass.ok) {
      expect(shortPass.invalid.some((item) => item.name === 'SEED_PASSWORD')).toBe(true);
    }

    const nonDemoOk = inspectEnvConfig({
      DEMO_MODE: '0',
      JWT_SECRET: 'valid-secret',
      RT_MODE: 'off',
    });
    expect(nonDemoOk.ok).toBe(true);

    const nonDemoSimInvalid = inspectEnvConfig({
      DEMO_MODE: '0',
      JWT_SECRET: 'valid-secret',
      RT_MODE: 'simulated',
    });
    expect(nonDemoSimInvalid.ok).toBe(false);
  });

  it('weryfikuje obecność wszystkich obsługiwanych zmiennych w .env.example', () => {
    const examplePath = path.join(REPO_ROOT, '.env.example');
    const content = fs.readFileSync(examplePath, 'utf8');
    const parsed = parseDotEnv(content);

    const expectedKeys = [
      'PORT',
      'DB_PATH',
      'JWT_SECRET',
      'DEMO_MODE',
      'DEMO_NOW',
      'GTFS_ZIP',
      'RT_MODE',
      'GTFS_RT_URL',
      'SEED_PASSWORD',
      'TERMS_VERSION',
      'EXPO_PUBLIC_API_URL',
      'EXPO_PUBLIC_USE_MOCKS',
      'VITE_API_URL',
    ];

    for (const key of expectedKeys) {
      expect(key in parsed, `Brak klucza ${key} w .env.example`).toBe(true);
    }
    expect(parsed.GTFS_RT_URL).toMatch(/^https:\/\//);
  });

  it('wykrywa brak node_modules i podaje instrukcję npm ci', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-demo-nm-'));
    try {
      const error = checkNodeModulesInstalled(tmpDir, { admin: false });
      expect(error).toContain('npm ci');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('demoProcess', () => {
  it('parsuje wynik ps i zbiera potomków od liści do korzenia', () => {
    const psSample = [
      '  100    1',
      '  200  100',
      '  201  100',
      '  300  200',
      '  301  300',
      '  999    1',
    ].join('\n');

    const table = parsePsOutput(psSample);
    expect(collectDescendantPids(100, table)).toEqual([301, 300, 201, 200]);
    expect(collectDescendantPids(999, table)).toEqual([]);
  });

  it('formatuje podsumowanie demo — hasło tylko gdy wygenerowane w tym uruchomieniu', () => {
    const firstRun = formatDemoSummary({
      ip: '192.168.1.44',
      alternatives: [{ interfaceName: 'en1', address: '172.20.10.2' }],
      apiPort: 3929,
      appPort: 8929,
      adminEnabled: true,
      adminPort: 5929,
      demoMode: true,
      envJustCreated: true,
      generatedPassword: 'kanar-test1234',
      apiLogRelativePath: '.agent/demo-api.log',
      adminLogRelativePath: '.agent/demo-admin.log',
      isLoopbackIp: false,
    });

    expect(firstRun).toContain('http://192.168.1.44:3929');
    expect(firstRun).toContain('http://localhost:5929');
    expect(firstRun).toContain('ania@kanaralert.test');
    expect(firstRun).toContain('moderator@kanaralert.test');
    expect(firstRun).toContain('kanar-test1234');
    expect(firstRun).toContain('172.20.10.2');
    expect(firstRun).toContain('Wi-Fi');
    expect(firstRun).toContain('kasuje konta i zgłoszenia');

    const secondRun = formatDemoSummary({
      ip: '192.168.1.44',
      alternatives: [],
      apiPort: 3929,
      appPort: 8929,
      adminEnabled: false,
      adminPort: 5173,
      demoMode: true,
      envJustCreated: false,
      generatedPassword: undefined,
      apiLogRelativePath: '.agent/demo-api.log',
      adminLogRelativePath: undefined,
      isLoopbackIp: false,
    });

    expect(secondRun).toContain('SEED_PASSWORD z pliku .env');
    expect(secondRun).not.toContain('kanar-test1234');
    expect(secondRun).not.toContain('Panel moderatora');

    const liveOk = formatDemoSummary({
      ip: '192.168.1.44',
      alternatives: [],
      apiPort: 3937,
      appPort: 8937,
      adminEnabled: true,
      adminPort: 5937,
      demoMode: false,
      live: {
        fileName: '20261227_20261229.zip',
        validFromIso: '2026-12-27',
        validToIso: '2026-12-29',
        dbRelativePath: './data/live.sqlite',
        rtMatchStats: {
          matched: 434,
          total: 434,
          ratio: 1,
          percent: 100,
          lowMatchWarning: false,
        },
        rtInitialError: null,
        warnings: [],
      },
      envJustCreated: false,
      generatedPassword: undefined,
      apiLogRelativePath: '.agent/demo-api.log',
      adminLogRelativePath: '.agent/demo-admin.log',
      isLoopbackIp: false,
    });

    expect(liveOk).toContain('Tryb live: prawdziwe dane ZTM');
    expect(liveOk).toContain('2026-12-27');
    expect(liveOk).toContain('2026-12-29');
    expect(liveOk).toContain('Kursy na żywo pasujące do rozkładu: 434/434');
    expect(liveOk).toContain('prawdziwego położenia');
    expect(liveOk).toContain('1–2 dni');
    expect(liveOk).toContain('Panel moderatora:   http://localhost:5937');
    expect(liveOk).not.toContain('poniżej 80%');

    const liveWarn = formatDemoSummary({
      ip: '192.168.1.44',
      alternatives: [],
      apiPort: 3937,
      appPort: 8937,
      adminEnabled: false,
      adminPort: 5173,
      demoMode: false,
      live: {
        fileName: '20261215_20261223.zip',
        validFromIso: '2026-12-15',
        validToIso: '2026-12-23',
        dbRelativePath: './data/live.sqlite',
        rtMatchStats: {
          matched: 99,
          total: 500,
          ratio: 99 / 500,
          percent: 20,
          lowMatchWarning: true,
        },
        rtInitialError: null,
        warnings: ['Brak sieci — użyto zapisanego archiwum.'],
      },
      envJustCreated: false,
      generatedPassword: undefined,
      apiLogRelativePath: '.agent/demo-api.log',
      adminLogRelativePath: undefined,
      isLoopbackIp: false,
    });

    expect(liveWarn).toContain('99/500');
    expect(liveWarn).toContain('poniżej 80%');
    expect(liveWarn).toContain('Brak sieci');
  });

  it('formatuje zrozumiały komunikat o zajętym porcie', () => {
    const msg = formatBusyPortError({
      serviceLabel: 'serwer API',
      port: 3000,
      flagName: '--api-port',
      suggestedPort: 3001,
    });
    expect(msg).toContain('Port 3000');
    expect(msg).toContain('jest już zajęty');
    expect(msg).toContain('--api-port 3001');
  });
});

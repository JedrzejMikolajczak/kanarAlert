import { describe, expect, it } from 'vitest';
import { parseMobileEnv } from './env';

describe('parseMobileEnv', () => {
  it('włącza tryb mock dla 1 i true bez wymagania adresu API', () => {
    expect(parseMobileEnv({ rawUseMocks: '1' })).toEqual({
      apiUrl: null,
      useMocks: true,
      apiUrlError: null,
    });

    expect(parseMobileEnv({ rawUseMocks: 'true' })).toEqual({
      apiUrl: null,
      useMocks: true,
      apiUrlError: null,
    });
  });

  it('normalizuje poprawny adres HTTP i usuwa końcowy ukośnik', () => {
    expect(
      parseMobileEnv({
        rawApiUrl: ' http://192.168.0.42:3000/ ',
        rawUseMocks: '0',
      }),
    ).toEqual({
      apiUrl: 'http://192.168.0.42:3000',
      useMocks: false,
      apiUrlError: null,
    });
  });

  it('wykrywa brak adresu API lub nieuzupełniony szablon bez rzucania wyjątku', () => {
    expect(parseMobileEnv({ rawUseMocks: '0' }).apiUrlError).toBe('missing');
    expect(
      parseMobileEnv({
        rawApiUrl: 'http://<IP-laptopa>:3000',
        rawUseMocks: '0',
      }).apiUrlError,
    ).toBe('placeholder');
    expect(
      parseMobileEnv({
        rawApiUrl: 'nie-jest-adresem',
        rawUseMocks: '0',
      }).apiUrlError,
    ).toBe('invalid');
  });
});

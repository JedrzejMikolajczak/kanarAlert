import {
  ERROR_MESSAGES,
  MOBILE_TEXTS,
  PUBLIC_ENDPOINT_MOCKS,
  type ConfigResponse,
} from '@kanaralert/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, isServerUnreachableError, shouldRetryApiError } from './errors';
import { createHttpApiClient } from './httpClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('createHttpApiClient', () => {
  it('pobiera i waliduje poprawną odpowiedź /v1/config oraz zgłasza online', async () => {
    const onConnectivityChange = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(PUBLIC_ENDPOINT_MOCKS.config));
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000/',
      fetchImpl: fetchMock,
      onConnectivityChange,
    });

    const result: ConfigResponse = await client.getConfig();

    expect(result).toEqual(PUBLIC_ENDPOINT_MOCKS.config);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://192.168.1.10:3000/v1/config',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(onConnectivityChange).toHaveBeenCalledWith(true);
  });

  it('wysyła współrzędne wyłącznie w treści POST (nigdy w URL) i dołącza token', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(PUBLIC_ENDPOINT_MOCKS.nearbyStops),
    );
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      getToken: () => 'test-token-123',
      fetchImpl: fetchMock,
    });

    await client.getNearbyStops({ lat: 52.4079, lon: 16.9125, radiusM: 500 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://192.168.1.10:3000/v1/stops/nearby');
    expect(String(url)).not.toContain('52.4079');
    expect(String(url)).not.toContain('16.9125');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ lat: 52.4079, lon: 16.9125, radiusM: 500 }));
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer test-token-123');
  });

  it('obsługuje 204 No Content dla DELETE /v1/incidents/:id', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      fetchImpl: fetchMock,
    });

    await expect(client.deleteIncident('inc-01')).resolves.toBeUndefined();
  });

  it('rozpoznaje błąd 4xx z kontraktem API (code, message) i nie ponawia go', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          error: {
            code: 'VALIDATION',
            message: ERROR_MESSAGES.VALIDATION,
          },
        },
        400,
      ),
    );
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      fetchImpl: fetchMock,
    });

    let caught: unknown;
    try {
      await client.getConfig();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    const apiErr = caught as ApiClientError;
    expect(apiErr.kind).toBe('api');
    expect(apiErr.status).toBe(400);
    expect(apiErr.code).toBe('VALIDATION');
    expect(apiErr.message).toBe(ERROR_MESSAGES.VALIDATION);
    expect(shouldRetryApiError(apiErr)).toBe(false);
    expect(isServerUnreachableError(apiErr)).toBe(false);
  });

  it('przekazuje retryAt dla błędu 429 REPORT_LIMIT', async () => {
    const retryAt = '2026-12-16T16:30:00+01:00';
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          error: {
            code: 'REPORT_LIMIT',
            message: ERROR_MESSAGES.REPORT_LIMIT,
            retryAt,
          },
        },
        429,
      ),
    );
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      fetchImpl: fetchMock,
    });

    await expect(
      client.createIncident({
        category: 'ticket_control',
        stopGroupId: 'stop-rondo-kaponiera',
        line: '5',
      }),
    ).rejects.toMatchObject({
      kind: 'api',
      status: 429,
      code: 'REPORT_LIMIT',
      retryAt,
    });
  });

  it('obsługuje nieznany kod błędu serwera (np. 500 INTERNAL)', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          error: {
            code: 'INTERNAL',
            message: 'Wewnętrzny błąd serwera.',
          },
        },
        500,
      ),
    );
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      fetchImpl: fetchMock,
    });

    await expect(client.getConfig()).rejects.toMatchObject({
      kind: 'api',
      status: 500,
      code: 'INTERNAL',
      message: 'Wewnętrzny błąd serwera.',
    });
  });

  it('rozpoznaje brak sieci i oznacza serwer jako niedostępny', async () => {
    const onConnectivityChange = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Network request failed');
    });
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      fetchImpl: fetchMock,
      onConnectivityChange,
    });

    let caught: unknown;
    try {
      await client.getConfig();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    const err = caught as ApiClientError;
    expect(err.kind).toBe('network');
    expect(err.message).toBe(MOBILE_TEXTS.errors.network);
    expect(isServerUnreachableError(err)).toBe(true);
    expect(shouldRetryApiError(err)).toBe(true);
    expect(onConnectivityChange).toHaveBeenCalledWith(false);
  });

  it('przerywa żądanie po przekroczeniu limitu czasu (timeout)', async () => {
    const onConnectivityChange = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    );

    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      timeoutMs: 20,
      fetchImpl: fetchMock,
      onConnectivityChange,
    });

    let caught: unknown;
    try {
      await client.getConfig();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    const err = caught as ApiClientError;
    expect(err.kind).toBe('timeout');
    expect(err.message).toBe(MOBILE_TEXTS.errors.timeout);
    expect(isServerUnreachableError(err)).toBe(true);
    expect(onConnectivityChange).toHaveBeenCalledWith(false);
  });

  it('przerywa żądanie po przekroczeniu limitu czasu również przy zawieszonym odczycie body', async () => {
    const onConnectivityChange = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return {
        ok: true,
        status: 200,
        json: () => new Promise(() => {}),
      } as unknown as Response;
    });

    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      timeoutMs: 25,
      fetchImpl: fetchMock,
      onConnectivityChange,
    });

    let caught: unknown;
    try {
      await client.getConfig();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    const err = caught as ApiClientError;
    expect(err.kind).toBe('timeout');
    expect(err.message).toBe(MOBILE_TEXTS.errors.timeout);
    expect(onConnectivityChange).toHaveBeenCalledWith(false);
  });

  it('zgłasza błąd schematu przy odpowiedzi 200 niezgodnej ze schematem Zod', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        ...PUBLIC_ENDPOINT_MOCKS.incidentDetail,
        author: { id: 'u1', email: 'leak@example.com', blocked: false },
      }),
    );
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      fetchImpl: fetchMock,
    });

    let caught: unknown;
    try {
      await client.getIncident('inc-01');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    const err = caught as ApiClientError;
    expect(err.kind).toBe('schema');
    expect(err.message).toBe(MOBILE_TEXTS.errors.schema);
    expect(shouldRetryApiError(err)).toBe(false);
  });

  it('zwraca czytelny błąd konfiguracji zamiast awarii, gdy brak adresu API', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = createHttpApiClient({
      baseUrl: null,
      fetchImpl: fetchMock,
    });

    await expect(client.getConfig()).rejects.toMatchObject({
      kind: 'config',
      message: MOBILE_TEXTS.errors.configMissingApiUrl,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('przy 401 na publicznym odczycie wywołuje onUnauthorized i ponawia żądanie jako gość', async () => {
    let currentToken: string | null = 'bad-token';
    const onUnauthorized = vi.fn(async () => {
      currentToken = null;
    });
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (auth) {
        return jsonResponse(
          { error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED } },
          401,
        );
      }
      return jsonResponse(PUBLIC_ENDPOINT_MOCKS.incidents);
    });

    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      getToken: () => currentToken,
      onUnauthorized,
      fetchImpl: fetchMock,
    });

    const result = await client.getIncidents();
    expect(result).toEqual(PUBLIC_ENDPOINT_MOCKS.incidents);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith('bad-token');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      (fetchMock.mock.calls[1]![1]?.headers as Record<string, string>).Authorization,
    ).toBeUndefined();
  });

  it('wysyła POST /v1/plan/refresh i waliduje odpowiedź schematem Zod', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(PUBLIC_ENDPOINT_MOCKS.planRefresh),
    );
    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      fetchImpl: fetchMock,
    });

    const body = {
      journeys: [
        {
          id: 'journey-direct-16',
          rides: [
            {
              tripId: 'mock-trip-16-1535',
              serviceDate: '2026-12-16',
              fromStopSequence: 1,
              toStopSequence: 4,
            },
          ],
        },
      ],
    };

    const result = await client.refreshPlan(body);

    expect(result).toEqual(PUBLIC_ENDPOINT_MOCKS.planRefresh);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://192.168.1.10:3000/v1/plan/refresh',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(body),
      }),
    );
  });

  it('nie wysyła tokenu i nie wywołuje onUnauthorized przy BAD_CREDENTIALS na /v1/auth/login', async () => {
    const onUnauthorized = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        { error: { code: 'BAD_CREDENTIALS', message: ERROR_MESSAGES.BAD_CREDENTIALS } },
        401,
      ),
    );

    const client = createHttpApiClient({
      baseUrl: 'http://192.168.1.10:3000',
      getToken: () => 'existing-token',
      onUnauthorized,
      fetchImpl: fetchMock,
    });

    await expect(
      client.login({ email: 'ania@kanaralert.test', password: 'wrong' }),
    ).rejects.toMatchObject({
      kind: 'api',
      status: 401,
      code: 'BAD_CREDENTIALS',
    });

    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(
      (fetchMock.mock.calls[0]![1]?.headers as Record<string, string>).Authorization,
    ).toBeUndefined();
  });
});

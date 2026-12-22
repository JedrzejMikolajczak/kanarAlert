import { describe, expect, it, vi } from 'vitest';
import { AdminApiError } from './errors';
import { createAdminApiClient, resolveApiBaseUrl } from './httpClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('createAdminApiClient', () => {
  it('normalizes base URL and falls back to localhost:3000', () => {
    expect(resolveApiBaseUrl(undefined)).toBe('http://localhost:3000');
    expect(resolveApiBaseUrl('  ')).toBe('http://localhost:3000');
    expect(resolveApiBaseUrl('http://127.0.0.1:4100///')).toBe('http://127.0.0.1:4100');
  });

  it('calls onUnauthorized when authenticated endpoint returns 401', async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code: 'UNAUTHENTICATED', message: 'Wymagane logowanie.' } }, 401),
    );

    const client = createAdminApiClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'secret-token',
      onUnauthorized,
      fetchImpl,
    });

    await expect(client.getIncidents('active')).rejects.toMatchObject({
      kind: 'api',
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    expect(onUnauthorized).toHaveBeenCalledWith('secret-token');
  });

  it('does not call onUnauthorized on 401 BAD_CREDENTIALS during login', async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code: 'BAD_CREDENTIALS', message: 'Złe dane.' } }, 401),
    );

    const client = createAdminApiClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => null,
      onUnauthorized,
      fetchImpl,
    });

    await expect(
      client.login({ email: 'mod@kanaralert.test', password: 'wrong' }),
    ).rejects.toBeInstanceOf(AdminApiError);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('validates schema and throws schema error on malformed payload', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ invalid: true }, 200));

    const client = createAdminApiClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'tok',
      fetchImpl,
    });

    await expect(client.getIncidents()).rejects.toMatchObject({
      kind: 'schema',
      status: 200,
    });
  });

  it('handles 204 No Content for removeIncident and sends Bearer token', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer tok-123');
      return new Response(null, { status: 204 });
    });

    const client = createAdminApiClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'tok-123',
      fetchImpl,
    });

    await expect(client.removeIncident('inc-1')).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://localhost:3000/v1/admin/incidents/inc-1',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('maps network failure to network AdminApiError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    const client = createAdminApiClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'tok',
      fetchImpl,
    });

    await expect(client.getIncidents()).rejects.toMatchObject({
      kind: 'network',
    });
  });
});

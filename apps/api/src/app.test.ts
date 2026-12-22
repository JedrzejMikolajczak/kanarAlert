import { APP_NAME } from '@kanaralert/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';

describe('GET /health', () => {
  const app = buildApp({ logger: false });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 with ok status', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', app: APP_NAME });
  });
});

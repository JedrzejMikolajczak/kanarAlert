import { APP_NAME, type HealthResponse } from '@kanaralert/shared';
import Fastify from 'fastify';

export function buildApp(options?: { logger?: boolean }) {
  const app = Fastify({ logger: options?.logger ?? true });

  app.get('/health', async (): Promise<HealthResponse> => {
    return { status: 'ok', app: APP_NAME };
  });

  return app;
}

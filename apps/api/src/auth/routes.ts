import {
  LoginBodySchema,
  RegisterBodySchema,
  type LoginResponse,
  type MeResponse,
  type RegisterResponse,
} from '@kanaralert/shared';
import type { FastifyInstance } from 'fastify';
import { parseOrThrow } from '../appErrors';
import { requireUser } from './guards';
import { loginUser, registerUser } from './service';

function trimEmailField(body: unknown): unknown {
  if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    if (typeof record.email === 'string') {
      return { ...record, email: record.email.trim() };
    }
  }
  return body;
}

export function registerAuthRoutes(app: FastifyInstance): void {
  app.post('/v1/auth/register', async (request, reply): Promise<RegisterResponse> => {
    const input = parseOrThrow(RegisterBodySchema, trimEmailField(request.body));
    const result = await registerUser({ db: app.db, clock: app.clock, config: app.config }, input);
    return reply.status(201).send(result);
  });

  app.post('/v1/auth/login', async (request): Promise<LoginResponse> => {
    const input = parseOrThrow(LoginBodySchema, trimEmailField(request.body));
    return loginUser({ db: app.db, config: app.config }, input);
  });

  app.get('/v1/auth/me', async (request): Promise<MeResponse> => {
    const user = await requireUser(request);
    return { user };
  });
}

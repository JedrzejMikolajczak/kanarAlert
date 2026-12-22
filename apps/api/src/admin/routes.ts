import {
  AdminIncidentsQuerySchema,
  AdminUserParamsSchema,
  IncidentParamsSchema,
  type AdminIncidentsResponse,
  type AdminUserActionResponse,
} from '@kanaralert/shared';
import type { FastifyInstance } from 'fastify';
import { AppError, parseOrThrow } from '../appErrors';
import { requireAdmin } from '../auth';
import { listAdminIncidents, removeIncidentAsAdmin, setUserBlockedAsAdmin } from './service';

export function registerAdminRoutes(app: FastifyInstance): void {
  void app.register(async (adminApp) => {
    // Panel moderatora może wysyłać POST/DELETE z nagłówkiem Content-Type: application/json i pustą treścią.
    adminApp.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      (_request, body, done) => {
        const text = typeof body === 'string' ? body.trim() : '';
        if (text === '') {
          done(null, undefined);
          return;
        }
        try {
          done(null, JSON.parse(text));
        } catch {
          done(new AppError('VALIDATION'));
        }
      },
    );

    adminApp.get('/v1/admin/incidents', async (request): Promise<AdminIncidentsResponse> => {
      const admin = await requireAdmin(request);
      const query = parseOrThrow(AdminIncidentsQuerySchema, request.query);
      const incidents = listAdminIncidents(adminApp.db, query, adminApp.clock.now(), admin.id);
      return { incidents };
    });

    adminApp.delete('/v1/admin/incidents/:id', async (request, reply): Promise<void> => {
      await requireAdmin(request);
      const params = parseOrThrow(IncidentParamsSchema, request.params);
      removeIncidentAsAdmin(adminApp.db, params.id);
      return reply.status(204).send();
    });

    adminApp.post(
      '/v1/admin/users/:id/block',
      async (request): Promise<AdminUserActionResponse> => {
        const admin = await requireAdmin(request);
        const params = parseOrThrow(AdminUserParamsSchema, request.params);
        const user = setUserBlockedAsAdmin(adminApp.db, {
          targetUserId: params.id,
          adminUserId: admin.id,
          blocked: true,
        });
        return { user };
      },
    );

    adminApp.post(
      '/v1/admin/users/:id/unblock',
      async (request): Promise<AdminUserActionResponse> => {
        const admin = await requireAdmin(request);
        const params = parseOrThrow(AdminUserParamsSchema, request.params);
        const user = setUserBlockedAsAdmin(adminApp.db, {
          targetUserId: params.id,
          adminUserId: admin.id,
          blocked: false,
        });
        return { user };
      },
    );
  });
}

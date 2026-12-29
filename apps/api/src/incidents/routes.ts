import {
  CreateIncidentBodySchema,
  IncidentParamsSchema,
  IncidentsQuerySchema,
  ReportSuggestionsBodySchema,
  VoteIncidentBodySchema,
  type CreateIncidentResponse,
  type IncidentResponse,
  type IncidentsResponse,
  type ReportSuggestionsResponse,
  type VoteIncidentResponse,
} from '@kanaralert/shared';
import type { FastifyInstance } from 'fastify';
import { parseOrThrow } from '../appErrors';
import { optionalUser, requireActiveUser } from '../auth';
import type { GetTripStopDelay } from '../gtfs/departures';
import type { RtDelayProvider } from '../rt';
import { createIncident, getIncidentById, listActiveIncidents, withdrawIncident } from './service';
import { getReportSuggestions } from './suggest';
import { voteOnIncident } from './votes';

export interface IncidentRouteOptions {
  getDelay?: GetTripStopDelay;
  rtProvider?: RtDelayProvider;
}

export function registerIncidentRoutes(
  app: FastifyInstance,
  options: IncidentRouteOptions = {},
): void {
  app.post('/v1/report-suggestions', async (request): Promise<ReportSuggestionsResponse> => {
    const body = parseOrThrow(ReportSuggestionsBodySchema, request.body);
    return getReportSuggestions(app.db, body, {
      nowMs: app.clock.now(),
      getDelay: options.getDelay,
      rtProvider: options.rtProvider,
    });
  });

  app.get('/v1/incidents', async (request): Promise<IncidentsResponse> => {
    const user = await optionalUser(request);
    const query = parseOrThrow(IncidentsQuerySchema, request.query);
    const incidents = listActiveIncidents(app.db, query, app.clock.now(), user?.id ?? null);
    return { incidents };
  });

  app.get('/v1/incidents/:id', async (request): Promise<IncidentResponse> => {
    const user = await optionalUser(request);
    const params = parseOrThrow(IncidentParamsSchema, request.params);
    return getIncidentById(app.db, params.id, app.clock.now(), user?.id ?? null);
  });

  app.post('/v1/incidents', async (request, reply): Promise<CreateIncidentResponse> => {
    const user = await requireActiveUser(request);
    const body = parseOrThrow(CreateIncidentBodySchema, request.body);
    const incident = createIncident(app.db, body, user.id, app.clock.now());
    return reply.status(201).send(incident);
  });

  app.delete('/v1/incidents/:id', async (request, reply): Promise<void> => {
    const user = await requireActiveUser(request);
    const params = parseOrThrow(IncidentParamsSchema, request.params);
    withdrawIncident(app.db, params.id, user.id, app.clock.now());
    return reply.status(204).send();
  });

  app.post('/v1/incidents/:id/votes', async (request): Promise<VoteIncidentResponse> => {
    const user = await requireActiveUser(request);
    const params = parseOrThrow(IncidentParamsSchema, request.params);
    const body = parseOrThrow(VoteIncidentBodySchema, request.body);
    return voteOnIncident(app.db, params.id, user.id, body.value, app.clock.now());
  });
}

import {
  CATEGORIES_BY_ID,
  ConfigResponseSchema,
  CreateIncidentResponseSchema,
  DEMO_NOW,
  ERROR_MESSAGES,
  IncidentResponseSchema,
  IncidentsResponseSchema,
  LinesResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  NearbyStopsResponseSchema,
  PlanResponseSchema,
  PUBLIC_ENDPOINT_MOCKS,
  RegisterResponseSchema,
  ReportSuggestionsResponseSchema,
  StopDeparturesResponseSchema,
  StopsResponseSchema,
  VoteIncidentResponseSchema,
  type CreateIncidentBody,
  type Incident,
  type IncidentsQuery,
  type LoginBody,
  type RegisterBody,
  type StopDeparturesQuery,
  type StopsQuery,
  type User,
  type VoteIncidentBody,
} from '@kanaralert/shared';
import type { ApiClient, TokenProvider } from './client';
import { addSecondsToIso } from './clock';
import { ApiClientError, isServerUnreachableError } from './errors';

export type MockApiClient = ApiClient & {
  setSimulatedError: (error: ApiClientError | null) => void;
  simulateNextError: (error: ApiClientError) => void;
  reset: () => void;
};

export type MockApiClientOptions = {
  delayMs?: number;
  simulatedError?: ApiClientError | null;
  getToken?: TokenProvider;
  onConnectivityChange?: (online: boolean) => void;
};

function normalizePolishText(value: string): string {
  return value
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

async function waitDelay(delayMs: number): Promise<void> {
  if (delayMs <= 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

export function createMockApiClient(options: MockApiClientOptions = {}): MockApiClient {
  const delayMs = options.delayMs ?? 0;
  let persistentError: ApiClientError | null = options.simulatedError ?? null;
  let nextError: ApiClientError | null = null;
  let nextIncidentSeq = 1;
  let nextUserSeq = 1;
  let mockCurrentUser: User | null = null;
  let incidentsState: Incident[] = PUBLIC_ENDPOINT_MOCKS.incidents.incidents.map((item) => ({
    ...item,
  }));

  async function runMock<T>(handler: () => T): Promise<T> {
    await waitDelay(delayMs);

    const activeError = nextError ?? persistentError;
    nextError = null;

    if (activeError) {
      if (isServerUnreachableError(activeError)) {
        options.onConnectivityChange?.(false);
      }
      throw activeError;
    }

    options.onConnectivityChange?.(true);
    return handler();
  }

  return {
    setSimulatedError: (error) => {
      persistentError = error;
    },

    simulateNextError: (error) => {
      nextError = error;
    },

    reset: () => {
      persistentError = null;
      nextError = null;
      nextIncidentSeq = 1;
      nextUserSeq = 1;
      mockCurrentUser = null;
      incidentsState = PUBLIC_ENDPOINT_MOCKS.incidents.incidents.map((item) => ({ ...item }));
    },

    getConfig: () => runMock(() => ConfigResponseSchema.parse(PUBLIC_ENDPOINT_MOCKS.config)),

    getStops: (query?: Partial<StopsQuery>) =>
      runMock(() => {
        const search = query?.q ? normalizePolishText(query.q.trim()) : '';
        const limit = query?.limit ?? 10;
        const filtered = search
          ? PUBLIC_ENDPOINT_MOCKS.stops.stops.filter((stop) =>
              normalizePolishText(stop.name).includes(search),
            )
          : PUBLIC_ENDPOINT_MOCKS.stops.stops;
        return StopsResponseSchema.parse({ stops: filtered.slice(0, limit) });
      }),

    getNearbyStops: () =>
      runMock(() => NearbyStopsResponseSchema.parse(PUBLIC_ENDPOINT_MOCKS.nearbyStops)),

    getStopDepartures: (groupId: string, query?: Partial<StopDeparturesQuery>) =>
      runMock(() => {
        const limit = query?.limit ?? 20;
        const foundStop =
          PUBLIC_ENDPOINT_MOCKS.stops.stops.find((stop) => stop.id === groupId) ??
          PUBLIC_ENDPOINT_MOCKS.departures.stop;
        return StopDeparturesResponseSchema.parse({
          stop: foundStop,
          departures: PUBLIC_ENDPOINT_MOCKS.departures.departures.slice(0, limit),
        });
      }),

    getLines: () => runMock(() => LinesResponseSchema.parse(PUBLIC_ENDPOINT_MOCKS.lines)),

    planJourney: () => runMock(() => PlanResponseSchema.parse(PUBLIC_ENDPOINT_MOCKS.plan)),

    getReportSuggestions: () =>
      runMock(() => ReportSuggestionsResponseSchema.parse(PUBLIC_ENDPOINT_MOCKS.reportSuggestions)),

    getIncidents: (query?: IncidentsQuery) =>
      runMock(() => {
        let filtered = incidentsState.filter((item) => item.status === 'active');
        if (query?.category && query.category.length > 0) {
          const allowed = new Set(query.category);
          filtered = filtered.filter((item) => allowed.has(item.category));
        }
        if (query?.line) {
          filtered = filtered.filter((item) => item.line === query.line);
        }
        return IncidentsResponseSchema.parse({ incidents: filtered });
      }),

    getIncident: (id: string) =>
      runMock(() => {
        const found = incidentsState.find((item) => item.id === id);
        if (!found) {
          throw new ApiClientError({
            kind: 'api',
            status: 404,
            code: 'NOT_FOUND',
            message: ERROR_MESSAGES.NOT_FOUND,
          });
        }
        return IncidentResponseSchema.parse(found);
      }),

    createIncident: (body: CreateIncidentBody) =>
      runMock(() => {
        const stop =
          PUBLIC_ENDPOINT_MOCKS.stops.stops.find((item) => item.id === body.stopGroupId) ??
          PUBLIC_ENDPOINT_MOCKS.stops.stops[0]!;
        const ttlS = CATEGORIES_BY_ID[body.category].ttlS;
        const created: Incident = {
          id: `inc-mock-${nextIncidentSeq++}`,
          lat: stop.lat,
          lon: stop.lon,
          category: body.category,
          line: body.line,
          stopGroupId: stop.id,
          stopName: stop.name,
          createdAt: DEMO_NOW,
          expiresAt: addSecondsToIso(DEMO_NOW, ttlS),
          status: 'active',
          confirms: 0,
          rejects: 0,
          myVote: null,
          isMine: true,
        };
        incidentsState = [created, ...incidentsState];
        return CreateIncidentResponseSchema.parse(created);
      }),

    deleteIncident: (id: string) =>
      runMock(() => {
        incidentsState = incidentsState.filter((item) => item.id !== id);
      }),

    voteIncident: (id: string, body: VoteIncidentBody) =>
      runMock(() => {
        const target = incidentsState.find((item) => item.id === id);
        if (!target) {
          throw new ApiClientError({
            kind: 'api',
            status: 404,
            code: 'NOT_FOUND',
            message: ERROR_MESSAGES.NOT_FOUND,
          });
        }
        if (target.myVote === body.value) {
          return VoteIncidentResponseSchema.parse(target);
        }
        let confirms = target.confirms;
        let rejects = target.rejects;
        if (target.myVote === 'confirm') {
          confirms = Math.max(0, confirms - 1);
        } else if (target.myVote === 'reject') {
          rejects = Math.max(0, rejects - 1);
        }
        if (body.value === 'confirm') {
          confirms += 1;
        } else {
          rejects += 1;
        }
        const updated: Incident = {
          ...target,
          confirms,
          rejects,
          myVote: body.value,
        };
        incidentsState = incidentsState.map((item) => (item.id === id ? updated : item));
        return VoteIncidentResponseSchema.parse(updated);
      }),

    register: (body: RegisterBody) =>
      runMock(() => {
        const normalizedEmail = body.email.trim().toLowerCase();
        const user: User = {
          id: `user-mock-${nextUserSeq++}`,
          email: normalizedEmail,
          role: 'user',
          blocked: false,
        };
        mockCurrentUser = user;
        return RegisterResponseSchema.parse({
          token: `mock-token-${user.id}`,
          user,
        });
      }),

    login: (body: LoginBody) =>
      runMock(() => {
        const normalizedEmail = body.email.trim().toLowerCase();
        const user: User = {
          id: PUBLIC_ENDPOINT_MOCKS.login.user.id,
          email: normalizedEmail,
          role: 'user',
          blocked: false,
        };
        mockCurrentUser = user;
        return LoginResponseSchema.parse({
          token: PUBLIC_ENDPOINT_MOCKS.login.token,
          user,
        });
      }),

    getMe: async () => {
      if (options.getToken) {
        const token = await options.getToken();
        if (!token) {
          throw new ApiClientError({
            kind: 'api',
            status: 401,
            code: 'UNAUTHENTICATED',
            message: ERROR_MESSAGES.UNAUTHENTICATED,
          });
        }
      }
      return runMock(() =>
        MeResponseSchema.parse({
          user: mockCurrentUser ?? PUBLIC_ENDPOINT_MOCKS.login.user,
        }),
      );
    },
  };
}

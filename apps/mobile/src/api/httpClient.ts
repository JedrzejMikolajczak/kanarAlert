import {
  ApiErrorResponseSchema,
  ConfigResponseSchema,
  CreateIncidentResponseSchema,
  IncidentResponseSchema,
  IncidentsResponseSchema,
  LinesResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  MOBILE_TEXTS,
  NearbyStopsResponseSchema,
  PlanRefreshResponseSchema,
  PlanResponseSchema,
  RegisterResponseSchema,
  ReportSuggestionsResponseSchema,
  StopDeparturesResponseSchema,
  StopsResponseSchema,
  VoteIncidentResponseSchema,
  type CreateIncidentBody,
  type IncidentsQuery,
  type LoginBody,
  type NearbyStopsBody,
  type PlanBody,
  type PlanRefreshBody,
  type RegisterBody,
  type ReportSuggestionsBody,
  type StopDeparturesQuery,
  type StopsQuery,
  type VoteIncidentBody,
} from '@kanaralert/shared';
import type { ApiClient, TokenProvider, UnauthorizedHandler } from './client';
import { ApiClientError, getDefaultErrorMessageForCode } from './errors';

export const DEFAULT_TIMEOUT_MS = 10_000;

type AuthMode = 'none' | 'optional' | 'required';

type RequestOptions = {
  authMode: AuthMode;
  skipAuth?: boolean;
  isRetry?: boolean;
};

type SafeParseSchema<T> = {
  safeParse: (data: unknown) => { success: true; data: T } | { success: false; error: unknown };
};

export type HttpApiClientOptions = {
  baseUrl: string | null;
  getToken?: TokenProvider;
  onUnauthorized?: UnauthorizedHandler;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onConnectivityChange?: (online: boolean) => void;
};

type FallbackErrorBody = {
  error: {
    code: string;
    message?: string;
  };
};

function isFallbackErrorBody(value: unknown): value is FallbackErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false;
  }
  const err = (value as { error: unknown }).error;
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as Record<string, unknown>;
  return typeof record.code === 'string' && record.code.length > 0;
}

function readJsonWithAbort(response: Response, signal: AbortSignal): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    if (signal.aborted) {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    const onAbort = () => {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };

    signal.addEventListener('abort', onAbort, { once: true });

    response.json().then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function buildQueryString(params: Record<string, string | number | string[] | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== '') {
          search.append(key, item);
        }
      }
    } else if (String(value) !== '') {
      search.append(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export function createHttpApiClient(options: HttpApiClientOptions): ApiClient {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const normalizedBaseUrl = options.baseUrl ? options.baseUrl.replace(/\/+$/, '') : null;

  async function request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    schema: SafeParseSchema<T> | null,
    body?: unknown,
    requestOptions: RequestOptions = { authMode: 'optional' },
  ): Promise<T> {
    if (!normalizedBaseUrl) {
      throw new ApiClientError({
        kind: 'config',
        message: MOBILE_TEXTS.errors.configMissingApiUrl,
      });
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let sentToken: string | null = null;
    if (requestOptions.authMode !== 'none' && !requestOptions.skipAuth && options.getToken) {
      const token = await options.getToken();
      if (token) {
        sentToken = token;
        headers.Authorization = `Bearer ${token}`;
      }
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let response: Response;
    let json: unknown;
    try {
      try {
        response = await fetchFn(`${normalizedBaseUrl}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (error) {
        options.onConnectivityChange?.(false);
        if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
          throw new ApiClientError({
            kind: 'timeout',
            message: MOBILE_TEXTS.errors.timeout,
            cause: error,
          });
        }
        throw new ApiClientError({
          kind: 'network',
          message: MOBILE_TEXTS.errors.network,
          cause: error,
        });
      }

      if (response.status === 204 && schema === null) {
        options.onConnectivityChange?.(true);
        return undefined as T;
      }

      try {
        json = await readJsonWithAbort(response, controller.signal);
      } catch (error) {
        if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
          options.onConnectivityChange?.(false);
          throw new ApiClientError({
            kind: 'timeout',
            message: MOBILE_TEXTS.errors.timeout,
            cause: error,
          });
        }
        options.onConnectivityChange?.(true);
        if (!response.ok) {
          if (response.status === 401 && sentToken) {
            await options.onUnauthorized?.(sentToken);
            if (requestOptions.authMode === 'optional' && !requestOptions.isRetry) {
              return request(method, path, schema, body, {
                authMode: 'optional',
                skipAuth: true,
                isRetry: true,
              });
            }
          }
          throw new ApiClientError({
            kind: 'http',
            status: response.status,
            message: MOBILE_TEXTS.errors.unknownHttp,
            cause: error,
          });
        }
        throw new ApiClientError({
          kind: 'schema',
          status: response.status,
          message: MOBILE_TEXTS.errors.schema,
          cause: error,
        });
      }

      options.onConnectivityChange?.(true);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const parsedError = ApiErrorResponseSchema.safeParse(json);
      const errorCode = parsedError.success
        ? parsedError.data.error.code
        : isFallbackErrorBody(json)
          ? json.error.code
          : undefined;

      if (response.status === 401 && sentToken && errorCode !== 'BAD_CREDENTIALS') {
        await options.onUnauthorized?.(sentToken);
        if (requestOptions.authMode === 'optional' && !requestOptions.isRetry) {
          return request(method, path, schema, body, {
            authMode: 'optional',
            skipAuth: true,
            isRetry: true,
          });
        }
      }

      if (parsedError.success) {
        const apiError = parsedError.data.error;
        throw new ApiClientError({
          kind: 'api',
          status: response.status,
          code: apiError.code,
          message: apiError.message,
          retryAt: apiError.code === 'REPORT_LIMIT' ? apiError.retryAt : undefined,
        });
      }

      if (isFallbackErrorBody(json)) {
        const code = json.error.code;
        const message =
          typeof json.error.message === 'string' && json.error.message.trim().length > 0
            ? json.error.message
            : getDefaultErrorMessageForCode(code);
        throw new ApiClientError({
          kind: 'api',
          status: response.status,
          code,
          message,
        });
      }

      throw new ApiClientError({
        kind: 'http',
        status: response.status,
        message: MOBILE_TEXTS.errors.unknownHttp,
      });
    }

    if (schema === null) {
      return undefined as T;
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiClientError({
        kind: 'schema',
        status: response.status,
        message: MOBILE_TEXTS.errors.schema,
        cause: parsed.error,
      });
    }

    return parsed.data;
  }

  return {
    getConfig: () => request('GET', '/v1/config', ConfigResponseSchema),

    getStops: (query?: Partial<StopsQuery>) => {
      const qs = buildQueryString({ q: query?.q, limit: query?.limit });
      return request('GET', `/v1/stops${qs}`, StopsResponseSchema);
    },

    getNearbyStops: (body: NearbyStopsBody) =>
      request('POST', '/v1/stops/nearby', NearbyStopsResponseSchema, body),

    getStopDepartures: (groupId: string, query?: Partial<StopDeparturesQuery>) => {
      const qs = buildQueryString({ limit: query?.limit });
      return request(
        'GET',
        `/v1/stops/${encodeURIComponent(groupId)}/departures${qs}`,
        StopDeparturesResponseSchema,
      );
    },

    getLines: () => request('GET', '/v1/lines', LinesResponseSchema),

    planJourney: (body: PlanBody) => request('POST', '/v1/plan', PlanResponseSchema, body),

    refreshPlan: (body: PlanRefreshBody) =>
      request('POST', '/v1/plan/refresh', PlanRefreshResponseSchema, body),

    getReportSuggestions: (body: ReportSuggestionsBody) =>
      request('POST', '/v1/report-suggestions', ReportSuggestionsResponseSchema, body),

    getIncidents: (query?: IncidentsQuery) => {
      const qs = buildQueryString({
        category: query?.category,
        line: query?.line,
      });
      return request('GET', `/v1/incidents${qs}`, IncidentsResponseSchema);
    },

    getIncident: (id: string) =>
      request('GET', `/v1/incidents/${encodeURIComponent(id)}`, IncidentResponseSchema),

    createIncident: (body: CreateIncidentBody) =>
      request('POST', '/v1/incidents', CreateIncidentResponseSchema, body, {
        authMode: 'required',
      }),

    deleteIncident: (id: string) =>
      request<void>('DELETE', `/v1/incidents/${encodeURIComponent(id)}`, null, undefined, {
        authMode: 'required',
      }),

    voteIncident: (id: string, body: VoteIncidentBody) =>
      request(
        'POST',
        `/v1/incidents/${encodeURIComponent(id)}/votes`,
        VoteIncidentResponseSchema,
        body,
        { authMode: 'required' },
      ),

    register: (body: RegisterBody) =>
      request('POST', '/v1/auth/register', RegisterResponseSchema, body, { authMode: 'none' }),

    login: (body: LoginBody) =>
      request('POST', '/v1/auth/login', LoginResponseSchema, body, { authMode: 'none' }),

    getMe: () =>
      request('GET', '/v1/auth/me', MeResponseSchema, undefined, { authMode: 'required' }),
  };
}

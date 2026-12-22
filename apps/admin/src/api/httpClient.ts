import {
  ADMIN_TEXTS,
  AdminIncidentsResponseSchema,
  AdminUserActionResponseSchema,
  ApiErrorResponseSchema,
  ConfigResponseSchema,
  LoginResponseSchema,
  type AdminIncidentsResponse,
  type AdminUserActionResponse,
  type ConfigResponse,
  type IncidentStatus,
  type LoginBody,
  type LoginResponse,
} from '@kanaralert/shared';
import { AdminApiError, getDefaultErrorMessageForCode } from './errors';

export const DEFAULT_API_BASE_URL = 'http://localhost:3000';
export const DEFAULT_TIMEOUT_MS = 10_000;

interface SafeParseSchema<T> {
  safeParse: (data: unknown) => { success: true; data: T } | { success: false; error: unknown };
}

interface FallbackErrorBody {
  error: {
    code: string;
    message?: string;
  };
}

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

export function resolveApiBaseUrl(envUrl?: string): string {
  const candidate = envUrl?.trim();
  const base = candidate && candidate.length > 0 ? candidate : DEFAULT_API_BASE_URL;
  return base.replace(/\/+$/, '');
}

export interface AdminApiClientOptions {
  baseUrl?: string;
  getToken: () => string | null;
  onUnauthorized?: (rejectedToken: string) => void;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface AdminApiClient {
  getConfig: (signal?: AbortSignal) => Promise<ConfigResponse>;
  login: (body: LoginBody) => Promise<LoginResponse>;
  getIncidents: (status?: IncidentStatus, signal?: AbortSignal) => Promise<AdminIncidentsResponse>;
  removeIncident: (incidentId: string) => Promise<void>;
  blockUser: (userId: string) => Promise<AdminUserActionResponse>;
  unblockUser: (userId: string) => Promise<AdminUserActionResponse>;
}

export function createAdminApiClient(options: AdminApiClientOptions): AdminApiClient {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseUrl = resolveApiBaseUrl(options.baseUrl);

  async function request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    schema: SafeParseSchema<T> | null,
    config: {
      authRequired: boolean;
      body?: unknown;
      signal?: AbortSignal;
    },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (config.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let sentToken: string | null = null;
    if (config.authRequired) {
      const token = options.getToken();
      if (token) {
        sentToken = token;
        headers.Authorization = `Bearer ${token}`;
      }
    }

    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => {
      controller.abort();
    };
    if (config.signal) {
      if (config.signal.aborted) {
        controller.abort();
      } else {
        config.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let response: Response;
    let json: unknown;

    try {
      try {
        response = await fetchFn(`${baseUrl}${path}`, {
          method,
          headers,
          body: config.body !== undefined ? JSON.stringify(config.body) : undefined,
          signal: controller.signal,
        });
      } catch (error) {
        if (config.signal?.aborted) {
          throw error;
        }
        if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
          throw new AdminApiError({
            kind: 'timeout',
            message: ADMIN_TEXTS.errors.timeout,
          });
        }
        throw new AdminApiError({
          kind: 'network',
          message: ADMIN_TEXTS.errors.network,
        });
      }

      if (response.status === 204 && schema === null) {
        return undefined as T;
      }

      try {
        json = await response.json();
      } catch {
        if (!response.ok) {
          if (response.status === 401 && sentToken) {
            options.onUnauthorized?.(sentToken);
          }
          throw new AdminApiError({
            kind: 'http',
            status: response.status,
            message: ADMIN_TEXTS.errors.unknownHttp,
          });
        }
        throw new AdminApiError({
          kind: 'schema',
          status: response.status,
          message: ADMIN_TEXTS.errors.schema,
        });
      }
    } finally {
      clearTimeout(timer);
      if (config.signal) {
        config.signal.removeEventListener('abort', onExternalAbort);
      }
    }

    if (!response.ok) {
      const parsedError = ApiErrorResponseSchema.safeParse(json);
      const errorCode = parsedError.success
        ? parsedError.data.error.code
        : isFallbackErrorBody(json)
          ? json.error.code
          : undefined;

      if (response.status === 401 && sentToken && errorCode !== 'BAD_CREDENTIALS') {
        options.onUnauthorized?.(sentToken);
      }

      if (parsedError.success) {
        throw new AdminApiError({
          kind: 'api',
          status: response.status,
          code: parsedError.data.error.code,
          message: parsedError.data.error.message,
        });
      }

      if (isFallbackErrorBody(json)) {
        const message =
          typeof json.error.message === 'string' && json.error.message.trim().length > 0
            ? json.error.message
            : getDefaultErrorMessageForCode(json.error.code);
        throw new AdminApiError({
          kind: 'api',
          status: response.status,
          code: json.error.code,
          message,
        });
      }

      throw new AdminApiError({
        kind: 'http',
        status: response.status,
        message: ADMIN_TEXTS.errors.unknownHttp,
      });
    }

    if (schema === null) {
      return undefined as T;
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new AdminApiError({
        kind: 'schema',
        status: response.status,
        message: ADMIN_TEXTS.errors.schema,
      });
    }

    return parsed.data;
  }

  return {
    getConfig: (signal?: AbortSignal) =>
      request('GET', '/v1/config', ConfigResponseSchema, {
        authRequired: false,
        signal,
      }),

    login: (body: LoginBody) =>
      request('POST', '/v1/auth/login', LoginResponseSchema, {
        authRequired: false,
        body,
      }),

    getIncidents: (status?: IncidentStatus, signal?: AbortSignal) => {
      const qs = status ? `?status=${encodeURIComponent(status)}` : '';
      return request('GET', `/v1/admin/incidents${qs}`, AdminIncidentsResponseSchema, {
        authRequired: true,
        signal,
      });
    },

    removeIncident: (incidentId: string) =>
      request<void>('DELETE', `/v1/admin/incidents/${encodeURIComponent(incidentId)}`, null, {
        authRequired: true,
      }),

    blockUser: (userId: string) =>
      request(
        'POST',
        `/v1/admin/users/${encodeURIComponent(userId)}/block`,
        AdminUserActionResponseSchema,
        {
          authRequired: true,
        },
      ),

    unblockUser: (userId: string) =>
      request(
        'POST',
        `/v1/admin/users/${encodeURIComponent(userId)}/unblock`,
        AdminUserActionResponseSchema,
        {
          authRequired: true,
        },
      ),
  };
}

import cors from '@fastify/cors';
import {
  APP_NAME,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  type ApiErrorResponse,
  type ConfigResponse,
  type GtfsMeta,
  type HealthResponse,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { ZodError } from 'zod';
import { registerAdminRoutes } from './admin';
import { AppError } from './appErrors';
import { registerAuthRoutes } from './auth';
import type { Clock } from './clock';
import type { AppConfig } from './config';
import { DEMO_LOCATION, getGtfsMeta as defaultGetGtfsMeta } from './db';
import { registerDeparturesRoutes, type GetTripStopDelay } from './gtfs/departures';
import { registerLinesRoutes } from './gtfs/lines';
import { registerStopsRoutes } from './gtfs/stops';
import { registerIncidentRoutes } from './incidents';
import { registerPlannerRoutes } from './planner/route';
import { createRtProviderFromGetDelay, type RtDelayProvider } from './rt';

export { AppError, parseOrThrow } from './appErrors';

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
    clock: Clock;
    db: Database.Database;
  }
}

export interface BuildAppOptions {
  config: AppConfig;
  clock: Clock;
  db: Database.Database;
  logger?: FastifyServerOptions['logger'];
  getGtfsMeta?: (db: Database.Database) => GtfsMeta;
  getDelay?: GetTripStopDelay;
  rtProvider?: RtDelayProvider;
}

const LOCAL_ADMIN_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body',
  'headers.authorization',
  'headers.cookie',
  'body',
  'password',
  'passwordHash',
  'jwtSecret',
  'token',
];

function stripQueryString(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex === -1 ? url : url.slice(0, queryIndex);
}

function buildLoggerConfig(logger: BuildAppOptions['logger']): FastifyServerOptions['logger'] {
  if (logger === false) {
    return false;
  }

  const baseOptions = {
    redact: {
      paths: REDACT_PATHS,
      remove: true,
    },
    serializers: {
      req(request: FastifyRequest) {
        return {
          method: request.method,
          url: stripQueryString(request.url),
        };
      },
      res(reply: { statusCode: number }) {
        return {
          statusCode: reply.statusCode,
        };
      },
    },
  };

  if (logger === undefined || logger === true) {
    return baseOptions;
  }

  return {
    ...logger,
    redact: baseOptions.redact,
    serializers: {
      ...(typeof logger === 'object' && 'serializers' in logger ? logger.serializers : undefined),
      ...baseOptions.serializers,
    },
  };
}

function isBadRequestParseError(error: FastifyError): boolean {
  if (
    error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
    error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY' ||
    error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' ||
    error.code === 'FST_ERR_CTP_BODY_TOO_LARGE'
  ) {
    return true;
  }
  return error.statusCode === 400;
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { config, clock, db } = options;
  const resolveGtfsMeta = options.getGtfsMeta ?? defaultGetGtfsMeta;

  const app = Fastify({
    logger: buildLoggerConfig(options.logger),
    frameworkErrors(error, request, reply) {
      const typedReply = reply as FastifyReply;
      if (error.code === 'FST_ERR_BAD_URL' || error.statusCode === 400) {
        const body: ApiErrorResponse = {
          error: {
            code: 'VALIDATION',
            message: ERROR_MESSAGES.VALIDATION,
          },
        };
        return typedReply.status(ERROR_HTTP_STATUS.VALIDATION).send(body);
      }

      request.log.error({ err: error }, 'Unhandled framework error');
      const body: ApiErrorResponse = {
        error: {
          code: 'INTERNAL',
          message: ERROR_MESSAGES.INTERNAL,
        },
      };
      return typedReply.status(ERROR_HTTP_STATUS.INTERNAL).send(body);
    },
  });

  app.decorate('config', config);
  app.decorate('clock', clock);
  app.decorate('db', db);

  void app.register(cors, {
    origin(origin, cb) {
      if (!origin) {
        cb(null, true);
        return;
      }
      cb(null, LOCAL_ADMIN_ORIGIN_RE.test(origin));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.setNotFoundHandler((_request, reply) => {
    const body: ApiErrorResponse = {
      error: {
        code: 'NOT_FOUND',
        message: ERROR_MESSAGES.NOT_FOUND,
      },
    };
    return reply.status(ERROR_HTTP_STATUS.NOT_FOUND).send(body);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send(error.toResponse());
    }

    if (error instanceof ZodError) {
      const body: ApiErrorResponse = {
        error: {
          code: 'VALIDATION',
          message: ERROR_MESSAGES.VALIDATION,
        },
      };
      return reply.status(ERROR_HTTP_STATUS.VALIDATION).send(body);
    }

    const fastifyError = error as FastifyError;
    if (isBadRequestParseError(fastifyError)) {
      const body: ApiErrorResponse = {
        error: {
          code: 'VALIDATION',
          message: ERROR_MESSAGES.VALIDATION,
        },
      };
      return reply.status(ERROR_HTTP_STATUS.VALIDATION).send(body);
    }

    request.log.error({ err: error }, 'Unhandled error');
    const body: ApiErrorResponse = {
      error: {
        code: 'INTERNAL',
        message: ERROR_MESSAGES.INTERNAL,
      },
    };
    return reply.status(ERROR_HTTP_STATUS.INTERNAL).send(body);
  });

  app.get('/health', async (): Promise<HealthResponse> => {
    return { status: 'ok', app: APP_NAME };
  });

  app.get('/v1/config', async (): Promise<ConfigResponse> => {
    return {
      serverTime: clock.nowIso(),
      demoMode: config.demoMode,
      demoLocation: config.demoMode ? DEMO_LOCATION : null,
      termsVersion: config.termsVersion,
      gtfs: resolveGtfsMeta(db),
    };
  });

  const rtProvider =
    options.rtProvider ??
    (options.getDelay ? createRtProviderFromGetDelay(options.getDelay) : undefined);
  const getDelay: GetTripStopDelay | undefined =
    options.getDelay ??
    (rtProvider
      ? (tripId, stopSequence) => rtProvider.getSnapshot().getDelay(tripId, stopSequence)
      : undefined);

  registerAuthRoutes(app);
  registerStopsRoutes(app);
  registerDeparturesRoutes(app, { getDelay, rtProvider });
  registerLinesRoutes(app);
  registerIncidentRoutes(app, { getDelay, rtProvider });
  registerAdminRoutes(app);
  registerPlannerRoutes(app, { getDelay, rtProvider });

  return app;
}

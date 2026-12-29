import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { createClock } from './clock';
import { loadConfig } from './config';
import {
  ensureLiveAccounts,
  getGtfsMeta,
  hasGtfsData,
  openDatabase,
  resetDemoData,
  runMigrations,
} from './db';
import { warmupPlanner } from './planner/route';
import {
  computeLiveTripMatchStats,
  createRtDelayService,
  formatLiveMatchMessage,
  formatLiveMatchWarning,
  formatScheduleExpiredWarning,
  isScheduleExpired,
  loadGtfsTripIdSet,
  type RtLogger,
} from './rt';

const SCHEDULE_VALIDITY_CHECK_INTERVAL_MS = 60_000;

const config = loadConfig();
const db = openDatabase(config.dbPath);
runMigrations(db);
const clock = createClock(config);

let appRef: FastifyInstance | null = null;
const rtLogger: RtLogger = {
  warn(obj, msg) {
    appRef?.log.warn(obj, msg);
  },
  info(obj, msg) {
    appRef?.log.info(obj, msg);
  },
};

const rtService = createRtDelayService({
  mode: config.rtMode,
  url: config.gtfsRtUrl,
  logger: rtLogger,
});

const app = buildApp({
  config,
  clock,
  db,
  getDelay: config.rtMode === 'off' ? undefined : rtService.getDelay,
  rtProvider: config.rtMode === 'off' ? undefined : rtService,
});
appRef = app;

let validityTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribeRtMatch: (() => void) | null = null;

const stopBackgroundMonitors = (): void => {
  if (validityTimer !== null) {
    clearInterval(validityTimer);
    validityTimer = null;
  }
  if (unsubscribeRtMatch !== null) {
    unsubscribeRtMatch();
    unsubscribeRtMatch = null;
  }
  rtService.stop();
};

app.addHook('onClose', async () => {
  stopBackgroundMonitors();
});

const shutdown = async () => {
  stopBackgroundMonitors();
  try {
    await app.close();
  } finally {
    db.close();
  }
  process.exit(0);
};

process.once('SIGINT', () => {
  void shutdown();
});
process.once('SIGTERM', () => {
  void shutdown();
});

function attachLiveMonitors(): void {
  if (config.rtMode === 'live' && rtService.subscribe && hasGtfsData(db)) {
    const gtfsTripIds = loadGtfsTripIdSet(db);
    let reportedInitial = false;
    let lastLowMatchWarning: boolean | null = null;

    unsubscribeRtMatch = rtService.subscribe(() => {
      const snapshot = rtService.getSnapshot();
      if (!snapshot.getTripIds) {
        return;
      }

      const stats = computeLiveTripMatchStats(snapshot.getTripIds(), gtfsTripIds);
      const shouldLog = !reportedInitial || lastLowMatchWarning !== stats.lowMatchWarning;
      if (!shouldLog) {
        return;
      }

      reportedInitial = true;
      lastLowMatchWarning = stats.lowMatchWarning;

      const payload = {
        event: 'rt_live_match',
        matched: stats.matched,
        total: stats.total,
        percent: stats.percent,
        lowMatchWarning: stats.lowMatchWarning,
      };

      if (stats.lowMatchWarning) {
        app.log.warn(payload, formatLiveMatchWarning(stats));
      } else {
        app.log.info(payload, formatLiveMatchMessage(stats));
      }
    });
  }

  if (!config.demoMode && hasGtfsData(db)) {
    const meta = getGtfsMeta(db);
    let expiredLogged = false;

    const checkValidity = (): void => {
      if (expiredLogged) {
        return;
      }
      if (isScheduleExpired(meta.validTo, clock.now())) {
        expiredLogged = true;
        app.log.warn(
          { event: 'gtfs_schedule_expired', validTo: meta.validTo },
          formatScheduleExpiredWarning(meta.validTo),
        );
      }
    };

    checkValidity();
    validityTimer = setInterval(checkValidity, SCHEDULE_VALIDITY_CHECK_INTERVAL_MS);
    validityTimer.unref?.();
  }
}

async function start(): Promise<void> {
  if (config.demoMode) {
    if (!hasGtfsData(db)) {
      app.log.warn(
        'Brak zaimportowanych danych GTFS w bazie — pomijam automatyczny reset demo. Uruchom: npm run gtfs:import',
      );
    } else {
      const result = await resetDemoData(db, {
        demoMode: config.demoMode,
        demoNow: config.demoNow,
        seedPassword: config.seedPassword,
        termsVersion: config.termsVersion,
      });
      app.log.info(
        {
          users: result.usersCount,
          incidents: result.incidentsCount,
          votes: result.votesCount,
        },
        'Automatyczny reset danych demo zakończony',
      );
    }
  } else if (config.seedPassword) {
    const result = await ensureLiveAccounts(db, {
      seedPassword: config.seedPassword,
      termsVersion: config.termsVersion,
      nowMs: clock.now(),
    });
    app.log.info(
      {
        created: result.createdCount,
        existing: result.existingCount,
      },
      'Sprawdzono konta startowe trybu live',
    );
  }

  attachLiveMonitors();
  rtService.start();
  await warmupPlanner(app);
  await app.listen({ host: '0.0.0.0', port: config.port });
}

start().catch((err: unknown) => {
  stopBackgroundMonitors();
  app.log.error(err);
  db.close();
  process.exit(1);
});

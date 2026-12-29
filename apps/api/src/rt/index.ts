import type { Clock } from '../clock';
import type { RtMode } from '../config';
import { createLiveDelayService } from './live';
import { createSimulatedRtSnapshot } from './simulated';
import { EMPTY_RT_SNAPSHOT, type RtDelayService, type RtLogger } from './types';

export {
  buildLiveDelaySnapshot,
  createLiveDelayService,
  createRtSnapshotFromLiveSnapshot,
  DEFAULT_FETCH_TIMEOUT_MS,
  DEFAULT_MAX_AGE_MS,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_REFRESH_INTERVAL_MS,
  lookupDelayInSnapshot,
  lookupTripStopStateInSnapshot,
  normalizeLiveDelay,
  type LiveDelayService,
  type LiveDelayServiceOptions,
  type LiveDelaySnapshot,
  type LiveTripUpdate,
  type NormalizedStopDelayEntry,
} from './live';
export {
  computeLiveTripMatchStats,
  formatLiveMatchMessage,
  formatLiveMatchWarning,
  formatScheduleExpiredWarning,
  isScheduleExpired,
  LIVE_MATCH_WARN_THRESHOLD,
  loadGtfsTripIdSet,
  type LiveTripMatchStats,
} from './matchStats';
export {
  decodeTripUpdatesFeed,
  encodeTripUpdatesFeed,
  type DecodedStopTimeUpdate,
  type DecodedTripUpdate,
  type DecodedTripUpdatesFeed,
  type EncodeFeedInput,
  type EncodeStopTimeUpdateInput,
  type EncodeTripUpdateInput,
} from './protobuf';
export {
  computeTripRtApplicabilityWindow,
  computeTripRtSchedule,
  isRtApplicableToTripInstance,
  RT_MAX_PAST_SCHEDULED_END_MS,
  RT_START_HORIZON_MS,
  type ComputedTripRtSchedule,
  type ComputeTripRtScheduleInput,
  type TripApplicabilityInput,
  type TripApplicabilityWindow,
} from './rules';
export {
  createSimulatedDelayProvider,
  createSimulatedRtSnapshot,
  DEFAULT_DELAYED_RATIO,
  DEFAULT_SIMULATED_SEED,
  MAX_SIMULATED_DELAY_S,
  type SimulatedDelayOptions,
} from './simulated';
export {
  CANCELED_RT_STATE,
  createRtProviderFromGetDelay,
  createRtSnapshotFromGetDelay,
  defaultGetTripStopDelay,
  EMPTY_RT_SNAPSHOT,
  OFF_RT_PROVIDER,
  PASSED_RT_STATE,
  SCHEDULED_RT_STATE,
  SKIPPED_RT_STATE,
  type GetTripStopDelay,
  type RtDelayProvider,
  type RtDelayService,
  type RtLogger,
  type RtSnapshot,
  type TripStopRtState,
} from './types';

export interface CreateRtDelayServiceOptions {
  mode: RtMode;
  url?: string;
  seed?: string;
  refreshIntervalMs?: number;
  maxAgeMs?: number;
  fetchTimeoutMs?: number;
  maxBodyBytes?: number;
  realClock?: Clock;
  fetchImpl?: typeof fetch;
  logger?: RtLogger;
}

const noop = (): void => {};

/**
 * Tworzy usługę opóźnień dla wybranego trybu `RT_MODE`:
 * - `off`: zawsze brak danych (`null`),
 * - `simulated`: powtarzalne opóźnienia 0–8 min dla ok. 40% kursów,
 * - `live`: pobieranie `trip_updates.pb` w tle co 30 s.
 */
export function createRtDelayService(options: CreateRtDelayServiceOptions): RtDelayService {
  if (options.mode === 'off') {
    return {
      mode: 'off',
      getDelay: () => null,
      getSnapshot: () => EMPTY_RT_SNAPSHOT,
      start: noop,
      stop: noop,
    };
  }

  if (options.mode === 'simulated') {
    const simulatedSnapshot = createSimulatedRtSnapshot({ seed: options.seed });
    return {
      mode: 'simulated',
      getDelay: simulatedSnapshot.getDelay,
      getSnapshot: () => simulatedSnapshot,
      start: noop,
      stop: noop,
    };
  }

  return createLiveDelayService({
    url: options.url,
    refreshIntervalMs: options.refreshIntervalMs,
    maxAgeMs: options.maxAgeMs,
    fetchTimeoutMs: options.fetchTimeoutMs,
    maxBodyBytes: options.maxBodyBytes,
    realClock: options.realClock,
    fetchImpl: options.fetchImpl,
    logger: options.logger,
  });
}

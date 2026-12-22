import type { Clock } from '../clock';
import type { RtMode } from '../config';
import { createLiveDelayService } from './live';
import { createSimulatedDelayProvider } from './simulated';
import type { RtDelayService, RtLogger } from './types';

export {
  buildLiveDelaySnapshot,
  createLiveDelayService,
  DEFAULT_FETCH_TIMEOUT_MS,
  DEFAULT_MAX_AGE_MS,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_REFRESH_INTERVAL_MS,
  lookupDelayInSnapshot,
  normalizeLiveDelay,
  type LiveDelayService,
  type LiveDelayServiceOptions,
  type LiveDelaySnapshot,
  type NormalizedStopDelayEntry,
} from './live';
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
  createSimulatedDelayProvider,
  DEFAULT_DELAYED_RATIO,
  DEFAULT_SIMULATED_SEED,
  MAX_SIMULATED_DELAY_S,
  type SimulatedDelayOptions,
} from './simulated';
export type { GetTripStopDelay, RtDelayService, RtLogger } from './types';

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
      start: noop,
      stop: noop,
    };
  }

  if (options.mode === 'simulated') {
    return {
      mode: 'simulated',
      getDelay: createSimulatedDelayProvider({ seed: options.seed }),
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

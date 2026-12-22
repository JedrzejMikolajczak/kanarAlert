import type { RtMode } from '../config';
import type { GetTripStopDelay } from '../gtfs/departures';

export type { GetTripStopDelay };

export interface RtLogger {
  warn(obj: Record<string, unknown>, msg?: string): void;
  info?(obj: Record<string, unknown>, msg?: string): void;
}

export interface RtDelayService {
  readonly mode: RtMode;
  readonly getDelay: GetTripStopDelay;
  start(): void;
  stop(): void;
}

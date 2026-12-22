const WARSAW_TIME_ZONE = 'Europe/Warsaw';

const warsawFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export interface Clock {
  now(): number;
  nowIso(): string;
}

export interface ManualClock extends Clock {
  set(epochMs: number): void;
  advance(deltaMs: number): void;
}

/**
 * Formatuje znacznik czasu (epoch ms) do ISO 8601 z przesunięciem strefy Europe/Warsaw
 * (poprawnie zimą +01:00 i latem +02:00, niezależnie od strefy czasowej komputera).
 */
export function formatWarsawIso(epochMs: number): string {
  if (!Number.isFinite(epochMs)) {
    throw new Error(`Nieprawidłowy znacznik czasu: ${String(epochMs)}`);
  }

  const parts = warsawFormatter.formatToParts(new Date(epochMs));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  const year = map.year!;
  const month = map.month!;
  const day = map.day!;
  const hour = map.hour!;
  const minute = map.minute!;
  const second = map.second!;

  const wallAsUtcMs = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  const epochWholeSecMs = Math.floor(epochMs / 1000) * 1000;
  const offsetMinutes = Math.round((wallAsUtcMs - epochWholeSecMs) / 60_000);

  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMinutes);
  const offsetHours = String(Math.floor(absOffset / 60)).padStart(2, '0');
  const offsetMins = String(absOffset % 60).padStart(2, '0');

  return `${year}-${month}-${day}T${hour}:${minute}:${second}${sign}${offsetHours}:${offsetMins}`;
}

function defaultMonotonicMs(): number {
  return Number(process.hrtime.bigint() / 1_000_000n);
}

export function createDemoClock(
  demoNowIso: string,
  monotonicMs: () => number = defaultMonotonicMs,
): Clock {
  const baseMs = Date.parse(demoNowIso);
  if (Number.isNaN(baseMs)) {
    throw new Error(`Nieprawidłowa data DEMO_NOW: ${demoNowIso}`);
  }

  const startMono = monotonicMs();

  return {
    now(): number {
      const elapsed = Math.max(0, Math.floor(monotonicMs() - startMono));
      return baseMs + elapsed;
    },
    nowIso(): string {
      return formatWarsawIso(this.now());
    },
  };
}

export function createSystemClock(): Clock {
  return {
    now(): number {
      return Date.now();
    },
    nowIso(): string {
      return formatWarsawIso(Date.now());
    },
  };
}

export function createManualClock(initialEpochMs: number): ManualClock {
  let currentMs = initialEpochMs;
  return {
    now(): number {
      return currentMs;
    },
    nowIso(): string {
      return formatWarsawIso(currentMs);
    },
    set(epochMs: number): void {
      currentMs = epochMs;
    },
    advance(deltaMs: number): void {
      currentMs += deltaMs;
    },
  };
}

export function createClock(options: { demoMode: boolean; demoNow: string }): Clock {
  if (options.demoMode) {
    return createDemoClock(options.demoNow);
  }
  return createSystemClock();
}

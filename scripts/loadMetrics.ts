export type LoadEndpointKind = 'incidents' | 'departures' | 'plan';

export interface LoadConfig {
  concurrency: number;
  durationS: number;
  thinkMs: number;
  timeoutMs: number;
  seed: number;
}

export const DEFAULT_LOAD_CONFIG: LoadConfig = {
  concurrency: 50,
  durationS: 60,
  thinkMs: 50,
  timeoutMs: 10_000,
  seed: 20261216,
};

export interface BucketCounts {
  ok2xx: number;
  status4xx: number;
  status5xx: number;
  timeouts: number;
  connectionErrors: number;
}

export interface BucketSummary extends BucketCounts {
  total: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

/**
 * Deterministyczny generator PRNG (Mulberry32) dla stałego ziarna w teście obciążenia.
 */
export function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Mieszanka ruchu: 70% zgłoszenia, 20% odjazdy, 10% planer.
 */
export function pickEndpointKind(rand01: number): LoadEndpointKind {
  if (rand01 < 0.7) {
    return 'incidents';
  }
  if (rand01 < 0.9) {
    return 'departures';
  }
  return 'plan';
}

/**
 * Percentyl metodą nearest-rank na posortowanej rosnąco tablicy.
 */
export function computePercentile(sortedValues: readonly number[], percentile: number): number {
  if (sortedValues.length === 0) {
    return 0;
  }
  const clampedP = Math.min(100, Math.max(0, percentile));
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((clampedP / 100) * sortedValues.length) - 1),
  );
  return sortedValues[index]!;
}

export function summarizeBucket(
  latenciesMs: readonly number[],
  counts: BucketCounts,
  durationS: number,
): BucketSummary {
  const total =
    counts.ok2xx + counts.status4xx + counts.status5xx + counts.timeouts + counts.connectionErrors;

  const sorted = [...latenciesMs].sort((a, b) => a - b);
  return {
    ...counts,
    total,
    rps: durationS > 0 ? total / durationS : 0,
    p50Ms: computePercentile(sorted, 50),
    p95Ms: computePercentile(sorted, 95),
    maxMs: sorted.length > 0 ? sorted[sorted.length - 1]! : 0,
  };
}

export function parseLoadArgs(argv: readonly string[]): LoadConfig {
  const config: LoadConfig = { ...DEFAULT_LOAD_CONFIG };

  for (const arg of argv) {
    if (!arg.startsWith('--')) {
      continue;
    }
    const [flag, rawValue] = arg.split('=');
    if (rawValue === undefined || rawValue.trim() === '') {
      throw new Error(`Brak wartości dla opcji ${flag}. Użyj formatu ${flag}=<liczba>.`);
    }
    const value = Number(rawValue);
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new Error(`Opcja ${flag} wymaga liczby całkowitej, otrzymano "${rawValue}".`);
    }

    switch (flag) {
      case '--concurrency':
        if (value < 1 || value > 500) {
          throw new Error('--concurrency musi być w zakresie 1..500.');
        }
        config.concurrency = value;
        break;
      case '--duration':
        if (value < 1 || value > 600) {
          throw new Error('--duration musi być w zakresie 1..600 s.');
        }
        config.durationS = value;
        break;
      case '--think-ms':
        if (value < 0 || value > 10_000) {
          throw new Error('--think-ms musi być w zakresie 0..10000 ms.');
        }
        config.thinkMs = value;
        break;
      case '--timeout-ms':
        if (value < 100 || value > 60_000) {
          throw new Error('--timeout-ms musi być w zakresie 100..60000 ms.');
        }
        config.timeoutMs = value;
        break;
      case '--seed':
        config.seed = value >>> 0;
        break;
      default:
        throw new Error(`Nieznana opcja: ${flag}`);
    }
  }

  return config;
}

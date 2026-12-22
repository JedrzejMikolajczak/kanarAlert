import {
  CATEGORY_IDS,
  LinesResponseSchema,
  StopsResponseSchema,
  type StopGroup,
} from '@kanaralert/shared';
import {
  createMulberry32,
  parseLoadArgs,
  pickEndpointKind,
  summarizeBucket,
  type BucketCounts,
  type BucketSummary,
  type LoadEndpointKind,
} from './loadMetrics';
import { startIsolatedDemoServer } from './smokeServer';

interface EndpointRecorder {
  latenciesMs: number[];
  counts: BucketCounts;
}

const STOP_QUERY_PREFIXES = ['a', 'b', 'c', 'd', 'g', 'k', 'm', 'o', 'p', 'r', 's', 'w'] as const;

function createRecorder(): EndpointRecorder {
  return {
    latenciesMs: [],
    counts: {
      ok2xx: 0,
      status4xx: 0,
      status5xx: 0,
      timeouts: 0,
      connectionErrors: 0,
    },
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return err.name === 'TimeoutError' || err.name === 'AbortError';
}

async function fetchStopPool(baseUrl: string): Promise<StopGroup[]> {
  const byId = new Map<string, StopGroup>();

  for (const prefix of STOP_QUERY_PREFIXES) {
    const res = await fetch(`${baseUrl}/v1/stops?q=${encodeURIComponent(prefix)}&limit=50`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status !== 200) {
      throw new Error(`Nie udało się pobrać listy przystanków (q=${prefix}): HTTP ${res.status}`);
    }
    const parsed = StopsResponseSchema.parse(await res.json());
    for (const stop of parsed.stops) {
      if (stop.lines.length > 0 && !byId.has(stop.id)) {
        byId.set(stop.id, stop);
      }
    }
  }

  const stops = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (stops.length < 20) {
    throw new Error(`Zbyt mała pula przystanków do testu obciążenia (${stops.length}).`);
  }
  return stops;
}

async function fetchLinePool(baseUrl: string): Promise<string[]> {
  const res = await fetch(`${baseUrl}/v1/lines`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status !== 200) {
    throw new Error(`Nie udało się pobrać listy linii: HTTP ${res.status}`);
  }
  const parsed = LinesResponseSchema.parse(await res.json());
  return parsed.lines.map((l) => l.line).sort();
}

function formatMs(value: number): string {
  return `${value.toFixed(1)} ms`;
}

function printSummaryRow(label: string, summary: BucketSummary, grandTotal: number): void {
  const share = grandTotal > 0 ? ((summary.total / grandTotal) * 100).toFixed(1) : '0.0';
  console.log(
    [
      label.padEnd(12),
      String(summary.total).padStart(7),
      `${share}%`.padStart(7),
      `${summary.rps.toFixed(1)}/s`.padStart(9),
      formatMs(summary.p50Ms).padStart(10),
      formatMs(summary.p95Ms).padStart(10),
      formatMs(summary.maxMs).padStart(10),
      String(summary.ok2xx).padStart(7),
      String(summary.status4xx).padStart(5),
      String(summary.status5xx).padStart(5),
      String(summary.timeouts).padStart(5),
      String(summary.connectionErrors).padStart(5),
    ].join('  '),
  );
}

async function main(): Promise<void> {
  const config = parseLoadArgs(process.argv.slice(2));

  console.log('=== KanarAlert Load Test ===');
  console.log(
    `Parametry: klienci=${config.concurrency}, czas=${config.durationS} s, przerwa(thinkMs)=${config.thinkMs} ms, timeout=${config.timeoutMs} ms, ziarno=${config.seed}`,
  );
  console.log('Uruchamianie świeżego serwera demo w osobnym procesie...');

  const server = await startIsolatedDemoServer('load');

  try {
    console.log(
      `Serwer gotowy: ${server.baseUrl} (PID serwera=${server.pid}, PID klienta=${process.pid})`,
    );

    const stops = await fetchStopPool(server.baseUrl);
    const lines = await fetchLinePool(server.baseUrl);
    console.log(
      `Pula danych: ${stops.length} unikalnych przystanków, ${lines.length} linii (stałe ziarno ${config.seed}).`,
    );
    console.log('Rozpoczynanie obciążenia...');

    const recorders: Record<LoadEndpointKind, EndpointRecorder> = {
      incidents: createRecorder(),
      departures: createRecorder(),
      plan: createRecorder(),
    };
    const errorSamples = new Map<string, number>();

    const recordErrorSample = (err: unknown): void => {
      const msg =
        err instanceof Error
          ? `${err.name}: ${err.message}${err.cause instanceof Error ? ` (${err.cause.message})` : ''}`
          : String(err);
      errorSamples.set(msg, (errorSamples.get(msg) ?? 0) + 1);
    };

    const startMs = performance.now();
    const endMs = startMs + config.durationS * 1_000;

    const runWorker = async (workerIndex: number): Promise<void> => {
      const rand = createMulberry32(config.seed + workerIndex * 1009);

      while (performance.now() < endMs) {
        const kind = pickEndpointKind(rand());
        const recorder = recorders[kind];
        const reqStart = performance.now();

        try {
          let res: Response;
          if (kind === 'incidents') {
            const variant = rand();
            let query = '';
            if (variant < 0.5) {
              query = '';
            } else if (variant < 0.75) {
              const cat = CATEGORY_IDS[Math.floor(rand() * CATEGORY_IDS.length)]!;
              query = `?category=${encodeURIComponent(cat)}`;
            } else if (lines.length > 0) {
              const line = lines[Math.floor(rand() * lines.length)]!;
              query = `?line=${encodeURIComponent(line)}`;
            }
            res = await fetch(`${server.baseUrl}/v1/incidents${query}`, {
              signal: AbortSignal.timeout(config.timeoutMs),
            });
          } else if (kind === 'departures') {
            const stop = stops[Math.floor(rand() * stops.length)]!;
            res = await fetch(
              `${server.baseUrl}/v1/stops/${encodeURIComponent(stop.id)}/departures?limit=20`,
              {
                signal: AbortSignal.timeout(config.timeoutMs),
              },
            );
          } else {
            const fromIdx = Math.floor(rand() * stops.length);
            let toIdx = Math.floor(rand() * (stops.length - 1));
            if (toIdx >= fromIdx) {
              toIdx += 1;
            }
            const fromStop = stops[fromIdx]!;
            const toStop = stops[toIdx]!;
            res = await fetch(`${server.baseUrl}/v1/plan`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                from: { type: 'stop', stopGroupId: fromStop.id },
                to: { type: 'stop', stopGroupId: toStop.id },
              }),
              signal: AbortSignal.timeout(config.timeoutMs),
            });
          }

          // Odczytujemy pełną treść odpowiedzi, aby zmierzyć pełny czas obsługi żądania.
          await res.arrayBuffer();
          const elapsedMs = performance.now() - reqStart;
          recorder.latenciesMs.push(elapsedMs);

          if (res.status >= 200 && res.status < 300) {
            recorder.counts.ok2xx += 1;
          } else if (res.status >= 400 && res.status < 500) {
            recorder.counts.status4xx += 1;
          } else if (res.status >= 500) {
            recorder.counts.status5xx += 1;
          } else {
            recorder.counts.connectionErrors += 1;
          }
        } catch (err) {
          const elapsedMs = performance.now() - reqStart;
          recorder.latenciesMs.push(elapsedMs);
          recordErrorSample(err);
          if (isTimeoutError(err)) {
            recorder.counts.timeouts += 1;
          } else {
            recorder.counts.connectionErrors += 1;
          }
        }

        if (config.thinkMs > 0) {
          const remaining = endMs - performance.now();
          if (remaining > 0) {
            await delay(Math.min(config.thinkMs, remaining));
          }
        }
      }
    };

    const workers = Array.from({ length: config.concurrency }, (_, i) => runWorker(i));
    await Promise.all(workers);

    const actualDurationS = (performance.now() - startMs) / 1_000;
    const incidentsSummary = summarizeBucket(
      recorders.incidents.latenciesMs,
      recorders.incidents.counts,
      actualDurationS,
    );
    const departuresSummary = summarizeBucket(
      recorders.departures.latenciesMs,
      recorders.departures.counts,
      actualDurationS,
    );
    const planSummary = summarizeBucket(
      recorders.plan.latenciesMs,
      recorders.plan.counts,
      actualDurationS,
    );

    const allLatencies = [
      ...recorders.incidents.latenciesMs,
      ...recorders.departures.latenciesMs,
      ...recorders.plan.latenciesMs,
    ];
    const allCounts: BucketCounts = {
      ok2xx: incidentsSummary.ok2xx + departuresSummary.ok2xx + planSummary.ok2xx,
      status4xx: incidentsSummary.status4xx + departuresSummary.status4xx + planSummary.status4xx,
      status5xx: incidentsSummary.status5xx + departuresSummary.status5xx + planSummary.status5xx,
      timeouts: incidentsSummary.timeouts + departuresSummary.timeouts + planSummary.timeouts,
      connectionErrors:
        incidentsSummary.connectionErrors +
        departuresSummary.connectionErrors +
        planSummary.connectionErrors,
    };
    const totalSummary = summarizeBucket(allLatencies, allCounts, actualDurationS);

    console.log('');
    console.log(
      [
        'Typ'.padEnd(12),
        'Żądania'.padStart(7),
        'Udział'.padStart(7),
        'RPS'.padStart(9),
        'p50'.padStart(10),
        'p95'.padStart(10),
        'maks.'.padStart(10),
        '2xx'.padStart(7),
        '4xx'.padStart(5),
        '5xx'.padStart(5),
        'tout'.padStart(5),
        'conn'.padStart(5),
      ].join('  '),
    );
    console.log('-'.repeat(118));
    printSummaryRow('incidents', incidentsSummary, totalSummary.total);
    printSummaryRow('departures', departuresSummary, totalSummary.total);
    printSummaryRow('plan', planSummary, totalSummary.total);
    console.log('-'.repeat(118));
    printSummaryRow('RAZEM', totalSummary, totalSummary.total);

    console.log('');
    console.log(
      `Model obciążenia: ${config.concurrency} równoległych klientów przez ${actualDurationS.toFixed(1)} s, przerwa między żądaniami każdego klienta (think time): ${config.thinkMs} ms.`,
    );
    console.log(
      'Uwaga: to pomiar na laptopie, na którym w tle pracują inne programy — nie stanowi dowodu gotowości na pilotaż.',
    );

    if (
      totalSummary.total === 0 ||
      totalSummary.status5xx > 0 ||
      totalSummary.timeouts > 0 ||
      totalSummary.connectionErrors > 0
    ) {
      if (errorSamples.size > 0) {
        console.error('\nPrzykładowe błędy klienta:');
        for (const [msg, count] of [...errorSamples.entries()].slice(0, 5)) {
          console.error(`  [${count}x] ${msg}`);
        }
      }
      const srvStatus = server.getStatus();
      if (srvStatus.exitCode !== null || srvStatus.signalCode !== null) {
        console.error(
          `\nSerwer zakończył się w trakcie testu (exitCode=${srvStatus.exitCode}, signal=${srvStatus.signalCode}). Ostatnie logi:\n${srvStatus.recentLogs.join('\n')}`,
        );
      }
      console.error(
        `\nWYNIK LOAD: BŁĄD — 5xx=${totalSummary.status5xx}, timeouts=${totalSummary.timeouts}, connectionErrors=${totalSummary.connectionErrors}.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `\nWYNIK LOAD: OK — 0 błędów 5xx, 0 timeoutów, 0 błędów połączenia (4xx=${totalSummary.status4xx}).`,
      );
    }
  } finally {
    await server.stop();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`\nWYNIK LOAD: BŁĄD — ${message}`);
  process.exitCode = 1;
});

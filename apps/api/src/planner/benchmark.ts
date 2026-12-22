import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from '../gtfs/import';
import { gtfsTimeToEpochMs } from '../gtfs/importHelpers';
import {
  buildPlannerGraph,
  loadPlannerNetworkFromDb,
  planRoutes,
  type PlannerQuery,
} from './index';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ZIP = path.resolve(__dirname, '../../../../data/gtfs/20261215_20261223.zip');

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx]!;
}

async function main(): Promise<void> {
  const zipPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_ZIP;
  const serviceDate = '2026-12-16';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-t07-bench-'));
  const dbPath = path.join(tmpDir, 'gtfs.sqlite');

  try {
    const db = openDatabase(dbPath);
    runMigrations(db);

    const tImport0 = performance.now();
    await importGtfsFromZip(db, zipPath);
    const importMs = performance.now() - tImport0;

    const memBefore = process.memoryUsage();
    const tLoad0 = performance.now();
    const rawNetwork = loadPlannerNetworkFromDb(db, serviceDate);
    const loadDbMs = performance.now() - tLoad0;

    const tBuild0 = performance.now();
    const graph = buildPlannerGraph(rawNetwork);
    const buildMs = performance.now() - tBuild0;
    const memAfter = process.memoryUsage();

    db.close();

    const groupIds = Array.from(graph.stopGroupToStopIdxs.keys()).sort();
    const rng = createRng(20261216);

    const makeQuery = (): PlannerQuery => {
      const usePoints = rng() < 0.3;
      const depSec =
        rng() < 0.1
          ? Math.floor(rng() * 3600) // po północy 00:00–01:00
          : 6 * 3600 + Math.floor(rng() * 17 * 3600); // 06:00–23:00
      const departAtMs = gtfsTimeToEpochMs(serviceDate, depSec);

      if (usePoints) {
        const sA = Math.floor(rng() * graph.stopCount);
        const sB = Math.floor(rng() * graph.stopCount);
        return {
          from: {
            type: 'point',
            lat: graph.stopLats[sA]! + (rng() - 0.5) * 0.004,
            lon: graph.stopLons[sA]! + (rng() - 0.5) * 0.006,
          },
          to: {
            type: 'point',
            lat: graph.stopLats[sB]! + (rng() - 0.5) * 0.004,
            lon: graph.stopLons[sB]! + (rng() - 0.5) * 0.006,
          },
          departAtMs,
        };
      }

      return {
        from: { type: 'stopGroup', stopGroupId: groupIds[Math.floor(rng() * groupIds.length)]! },
        to: { type: 'stopGroup', stopGroupId: groupIds[Math.floor(rng() * groupIds.length)]! },
        departAtMs,
      };
    };

    // Rozgrzanie (20 zapytań)
    for (let i = 0; i < 20; i += 1) {
      planRoutes(graph, makeQuery());
    }

    // Pomiar (200 losowych zapytań)
    const sampleCount = 200;
    const timesMs: number[] = [];
    let nonEmpty = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const q = makeQuery();
      const t0 = performance.now();
      const res = planRoutes(graph, q);
      timesMs.push(performance.now() - t0);
      if (res.length > 0) nonEmpty += 1;
    }

    timesMs.sort((a, b) => a - b);
    const p50 = percentile(timesMs, 0.5);
    const p95 = percentile(timesMs, 0.95);
    const max = timesMs[timesMs.length - 1]!;
    const min = timesMs[0]!;

    console.log(
      JSON.stringify(
        {
          serviceDate,
          stops: graph.stopCount,
          routes: graph.routeCount,
          trips: graph.tripCount,
          patterns: graph.patternCount,
          stopTimes: graph.arrTimes.length,
          footpaths: graph.footpathTarget.length,
          importMs: Number(importMs.toFixed(1)),
          loadDbMs: Number(loadDbMs.toFixed(1)),
          buildGraphMs: Number(buildMs.toFixed(1)),
          rssBeforeMiB: Number((memBefore.rss / (1024 * 1024)).toFixed(1)),
          rssAfterMiB: Number((memAfter.rss / (1024 * 1024)).toFixed(1)),
          heapDeltaMiB: Number(
            ((memAfter.heapUsed - memBefore.heapUsed) / (1024 * 1024)).toFixed(1),
          ),
          samples: sampleCount,
          nonEmpty,
          minMs: Number(min.toFixed(2)),
          p50Ms: Number(p50.toFixed(2)),
          p95Ms: Number(p95.toFixed(2)),
          maxMs: Number(max.toFixed(2)),
        },
        null,
        2,
      ),
    );

    if (max >= 500) {
      process.exitCode = 1;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});

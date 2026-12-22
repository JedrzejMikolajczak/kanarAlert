import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_LOAD_CONFIG,
  computePercentile,
  createMulberry32,
  parseLoadArgs,
  pickEndpointKind,
  summarizeBucket,
} from './loadMetrics';

describe('loadMetrics', () => {
  it('generuje deterministyczny ciąg liczb dla stałego ziarna', () => {
    const a = createMulberry32(20261216);
    const b = createMulberry32(20261216);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    assert.deepEqual(seqA, seqB);
    for (const v of seqA) {
      assert.ok(v >= 0 && v < 1);
    }
  });

  it('rozdziela mieszankę ruchu 70% incidents / 20% departures / 10% plan', () => {
    const rand = createMulberry32(42);
    const counts = { incidents: 0, departures: 0, plan: 0 };
    const total = 10_000;
    for (let i = 0; i < total; i += 1) {
      counts[pickEndpointKind(rand())] += 1;
    }
    assert.ok(Math.abs(counts.incidents / total - 0.7) < 0.02);
    assert.ok(Math.abs(counts.departures / total - 0.2) < 0.02);
    assert.ok(Math.abs(counts.plan / total - 0.1) < 0.02);
  });

  it('poprawnie liczy percentyle p50, p95 i maks.', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(computePercentile(values, 50), 50);
    assert.equal(computePercentile(values, 95), 95);
    assert.equal(computePercentile([], 95), 0);

    const summary = summarizeBucket(
      [50, 10, 100, 20, 30],
      { ok2xx: 4, status4xx: 1, status5xx: 0, timeouts: 0, connectionErrors: 0 },
      2,
    );
    assert.equal(summary.total, 5);
    assert.equal(summary.rps, 2.5);
    assert.equal(summary.p50Ms, 30);
    assert.equal(summary.p95Ms, 100);
    assert.equal(summary.maxMs, 100);
  });

  it('parsuje argumenty CLI i odrzuca błędne wartości', () => {
    assert.deepEqual(parseLoadArgs([]), DEFAULT_LOAD_CONFIG);
    assert.deepEqual(
      parseLoadArgs([
        '--duration=5',
        '--concurrency=10',
        '--think-ms=0',
        '--timeout-ms=3000',
        '--seed=99',
      ]),
      {
        durationS: 5,
        concurrency: 10,
        thinkMs: 0,
        timeoutMs: 3000,
        seed: 99,
      },
    );

    assert.throws(() => parseLoadArgs(['--duration=0']));
    assert.throws(() => parseLoadArgs(['--unknown=1']));
    assert.throws(() => parseLoadArgs(['--concurrency=abc']));
  });
});

import type { Incident, VoteValue } from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { AppError } from '../appErrors';
import { applyVoteRule, resolveIncidentStatus } from './rules';
import { toPublicIncident, type IncidentRow } from './service';

interface VoteStatsRow {
  confirms: number;
  rejects: number;
  my_vote: VoteValue | null;
}

/**
 * Oddaje lub zmienia głos na zgłoszenie w transakcji `immediate`.
 * Kolejność sprawdzeń domenowych:
 * 1. istnienie zgłoszenia (`404 NOT_FOUND`),
 * 2. głos na własne zgłoszenie (`403 OWN_INCIDENT`),
 * 3. aktywność zgłoszenia w chwili `nowMs` (`409 INCIDENT_CLOSED`, bez zapisu),
 * 4. aktualizacja tabeli `votes` i (gdy głos się zmienił) `expires_at` / `status`.
 */
export function voteOnIncident(
  db: Database.Database,
  incidentId: string,
  userId: string,
  value: VoteValue,
  nowMs: number,
): Incident {
  const runInTx = db.transaction((): Incident => {
    const row = db
      .prepare(
        `SELECT
           id, user_id, category, line, stop_group_id, stop_name, lat, lon, status, created_at, expires_at
         FROM incidents
         WHERE id = ?`,
      )
      .get(incidentId) as IncidentRow | undefined;

    if (!row) {
      throw new AppError('NOT_FOUND');
    }

    if (row.user_id === userId) {
      throw new AppError('OWN_INCIDENT');
    }

    if (resolveIncidentStatus(row.status, row.expires_at, nowMs) !== 'active') {
      throw new AppError('INCIDENT_CLOSED');
    }

    const stats = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN value = 'confirm' THEN 1 ELSE 0 END), 0) AS confirms,
           COALESCE(SUM(CASE WHEN value = 'reject' THEN 1 ELSE 0 END), 0) AS rejects,
           MAX(CASE WHEN user_id = ? THEN value ELSE NULL END) AS my_vote
         FROM votes
         WHERE incident_id = ?`,
      )
      .get(userId, incidentId) as VoteStatsRow;

    const outcome = applyVoteRule({
      category: row.category,
      createdAtMs: row.created_at,
      expiresAtMs: row.expires_at,
      confirms: stats.confirms,
      rejects: stats.rejects,
      previousVote: stats.my_vote,
      nextVote: value,
      nowMs,
    });

    if (outcome.changed) {
      db.prepare(
        `INSERT INTO votes (incident_id, user_id, value, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(incident_id, user_id)
         DO UPDATE SET value = excluded.value, created_at = excluded.created_at`,
      ).run(incidentId, userId, value, nowMs);

      if (outcome.expiresAtMs !== row.expires_at || outcome.status !== row.status) {
        db.prepare(
          `UPDATE incidents
           SET expires_at = ?, status = ?
           WHERE id = ?`,
        ).run(outcome.expiresAtMs, outcome.status, incidentId);
      }
    }

    return toPublicIncident(
      {
        ...row,
        status: outcome.status,
        expires_at: outcome.expiresAtMs,
        confirms: outcome.confirms,
        rejects: outcome.rejects,
        my_vote: value,
      },
      nowMs,
      userId,
    );
  });

  return runInTx.immediate();
}

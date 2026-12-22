import type { AdminIncident, AdminIncidentsQuery, User } from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { AppError } from '../appErrors';
import { findUserById } from '../auth';
import { toPublicIncident, type IncidentWithVotesRow } from '../incidents';

interface AdminIncidentRow extends IncidentWithVotesRow {
  author_id: string;
  author_email: string;
  author_blocked: number;
}

/**
 * Zwraca listę zgłoszeń dla moderatora z danymi autora, posortowaną od najnowszych.
 * Filtr `status` działa na statusie efektywnym w chwili `nowMs` (wygasłe zgłoszenia
 * mają w bazie `status = 'active'` oraz `expires_at <= nowMs`).
 * Pola `myVote` i `isMine` są liczone względem zalogowanego moderatora (`adminUserId`),
 * tak samo jak w publicznych endpointach zgłoszeń.
 */
export function listAdminIncidents(
  db: Database.Database,
  query: AdminIncidentsQuery,
  nowMs: number,
  adminUserId: string,
): AdminIncident[] {
  const conditions: string[] = [];
  const params: unknown[] = [adminUserId];

  if (query.status === 'active') {
    conditions.push(`i.status = 'active'`, `i.expires_at > ?`);
    params.push(nowMs);
  } else if (query.status === 'expired') {
    conditions.push(`(i.status = 'expired' OR (i.status = 'active' AND i.expires_at <= ?))`);
    params.push(nowMs);
  } else if (query.status !== undefined) {
    conditions.push(`i.status = ?`);
    params.push(query.status);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `SELECT
         i.id,
         i.user_id,
         i.category,
         i.line,
         i.stop_group_id,
         i.stop_name,
         i.lat,
         i.lon,
         i.status,
         i.created_at,
         i.expires_at,
         COALESCE(SUM(CASE WHEN v.value = 'confirm' THEN 1 ELSE 0 END), 0) AS confirms,
         COALESCE(SUM(CASE WHEN v.value = 'reject' THEN 1 ELSE 0 END), 0) AS rejects,
         MAX(CASE WHEN v.user_id = ? THEN v.value ELSE NULL END) AS my_vote,
         u.id AS author_id,
         u.email AS author_email,
         u.blocked AS author_blocked
       FROM incidents i
       JOIN users u ON u.id = i.user_id
       LEFT JOIN votes v ON v.incident_id = i.id
       ${whereClause}
       GROUP BY i.id
       ORDER BY i.created_at DESC, i.id ASC`,
    )
    .all(...params) as AdminIncidentRow[];

  return rows.map((row) => ({
    ...toPublicIncident(row, nowMs, adminUserId),
    author: {
      id: row.author_id,
      email: row.author_email,
      blocked: row.author_blocked !== 0,
    },
  }));
}

/**
 * Usuwa zgłoszenie przez zmianę statusu na `removed` (wiersz i głosy zostają w bazie).
 * Działa idempotentnie dla każdego istniejącego zgłoszenia, niezależnie od bieżącego statusu
 * (w tym wygasłego, odrzuconego, wycofanego lub już usuniętego). Nieznane id daje `404 NOT_FOUND`.
 */
export function removeIncidentAsAdmin(db: Database.Database, incidentId: string): void {
  const result = db.prepare(`UPDATE incidents SET status = 'removed' WHERE id = ?`).run(incidentId);

  if (result.changes === 0) {
    throw new AppError('NOT_FOUND');
  }
}

/**
 * Blokuje lub odblokowuje konto użytkownika.
 * Moderator nie może zablokować samego siebie (`403 FORBIDDEN`).
 * Może zablokować lub odblokować dowolne inne istniejące konto (w tym innego moderatora).
 * Operacja jest idempotentna i nie usuwa zgłoszeń autora.
 */
export function setUserBlockedAsAdmin(
  db: Database.Database,
  params: {
    targetUserId: string;
    adminUserId: string;
    blocked: boolean;
  },
): User {
  if (params.blocked && params.targetUserId === params.adminUserId) {
    throw new AppError('FORBIDDEN', 'Nie możesz zablokować własnego konta.');
  }

  const runInTx = db.transaction((): User => {
    const existing = findUserById(db, params.targetUserId);
    if (!existing) {
      throw new AppError('NOT_FOUND');
    }

    if (existing.blocked !== params.blocked) {
      db.prepare(`UPDATE users SET blocked = ? WHERE id = ?`).run(
        params.blocked ? 1 : 0,
        params.targetUserId,
      );
    }

    return {
      ...existing,
      blocked: params.blocked,
    };
  });

  return runInTx.immediate();
}

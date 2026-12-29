import type Database from 'better-sqlite3';
import { hashPassword } from '../auth/password';
import {
  DEMO_USERS,
  SEED_PASSWORD_MAX_LENGTH,
  SEED_PASSWORD_MIN_LENGTH,
  type DemoUserSpec,
} from './seed';

export interface EnsureLiveAccountsOptions {
  readonly seedPassword: string | undefined;
  readonly termsVersion: string;
  readonly nowMs: number;
  readonly accounts?: readonly DemoUserSpec[];
}

export interface EnsureLiveAccountsResult {
  readonly createdCount: number;
  readonly existingCount: number;
  readonly totalSeedAccounts: number;
}

function assertValidLiveSeedPassword(seedPassword: string | undefined): string {
  if (!seedPassword || seedPassword.length === 0) {
    throw new Error(
      'Brak zmiennej środowiskowej SEED_PASSWORD wymaganej do utworzenia kont startowych. ' +
        `Ustaw SEED_PASSWORD (min. ${SEED_PASSWORD_MIN_LENGTH} znaków) w pliku .env.`,
    );
  }

  if (
    seedPassword.length < SEED_PASSWORD_MIN_LENGTH ||
    seedPassword.length > SEED_PASSWORD_MAX_LENGTH
  ) {
    throw new Error(
      `Zmienna SEED_PASSWORD musi mieć od ${SEED_PASSWORD_MIN_LENGTH} do ${SEED_PASSWORD_MAX_LENGTH} znaków (zgodnie z kontraktem rejestracji).`,
    );
  }

  return seedPassword;
}

/**
 * Zakłada brakujące konta startowe z `DEMO_USERS` w bazie trybu live (np. `data/live.sqlite`).
 *
 * W przeciwieństwie do `resetDemoData`:
 * - nigdy nie usuwa ani nie nadpisuje istniejących kont (w tym ich roli, hasła czy blokady),
 * - nigdy nie dodaje zmyślonych zgłoszeń ani głosów,
 * - nigdy nie kasuje zgłoszeń ani głosów dodanych przez użytkowników.
 */
export async function ensureLiveAccounts(
  db: Database.Database,
  options: EnsureLiveAccountsOptions,
): Promise<EnsureLiveAccountsResult> {
  const seedPassword = assertValidLiveSeedPassword(options.seedPassword);

  if (!Number.isFinite(options.nowMs)) {
    throw new Error(`Nieprawidłowy znacznik czasu: ${String(options.nowMs)}`);
  }

  const accounts = options.accounts ?? DEMO_USERS;

  const findExistingStmt = db.prepare(
    `SELECT 1 AS found
     FROM users
     WHERE id = ? OR email = ? COLLATE NOCASE
     LIMIT 1`,
  );

  const missingAccounts: DemoUserSpec[] = [];
  for (const account of accounts) {
    const exists = findExistingStmt.get(account.id, account.email);
    if (!exists) {
      missingAccounts.push(account);
    }
  }

  if (missingAccounts.length === 0) {
    return {
      createdCount: 0,
      existingCount: accounts.length,
      totalSeedAccounts: accounts.length,
    };
  }

  const passwordHashes = await Promise.all(missingAccounts.map(() => hashPassword(seedPassword)));

  let createdCount = 0;

  const runInTx = db.transaction(() => {
    const insertUser = db.prepare(
      `INSERT OR IGNORE INTO users (
         id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at
       ) VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
    );

    missingAccounts.forEach((account, index) => {
      const info = insertUser.run(
        account.id,
        account.email,
        passwordHashes[index]!,
        account.role,
        options.termsVersion,
        options.nowMs,
        options.nowMs,
      );
      if (info.changes > 0) {
        createdCount += 1;
      }
    });
  });

  runInTx.immediate();

  return {
    createdCount,
    existingCount: accounts.length - createdCount,
    totalSeedAccounts: accounts.length,
  };
}

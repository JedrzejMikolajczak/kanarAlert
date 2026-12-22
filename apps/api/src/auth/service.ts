import { randomUUID } from 'node:crypto';
import type { AuthResponse, LoginBody, RegisterBody, User } from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { AppError } from '../appErrors';
import type { Clock } from '../clock';
import type { AppConfig } from '../config';
import { signUserToken } from './jwt';
import { hashPassword, verifyDummyPassword, verifyPassword } from './password';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: string;
  blocked: number;
}

type PublicUserRow = Omit<UserRow, 'password_hash'>;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toPublicUser(row: PublicUserRow): User {
  return {
    id: row.id,
    email: row.email,
    role: row.role === 'admin' ? 'admin' : 'user',
    blocked: row.blocked !== 0,
  };
}

function isEmailUniqueConstraintError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return (
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    (typeof code === 'string' &&
      code.startsWith('SQLITE_CONSTRAINT') &&
      error.message.includes('users.email'))
  );
}

export function findUserById(db: Database.Database, userId: string): User | null {
  const row = db.prepare('SELECT id, email, role, blocked FROM users WHERE id = ?').get(userId) as
    PublicUserRow | undefined;

  return row ? toPublicUser(row) : null;
}

export interface RegisterUserDeps {
  db: Database.Database;
  clock: Clock;
  config: AppConfig;
}

export async function registerUser(
  deps: RegisterUserDeps,
  input: RegisterBody,
): Promise<AuthResponse> {
  if (input.termsVersion !== deps.config.termsVersion) {
    throw new AppError('VALIDATION');
  }

  const email = normalizeEmail(input.email);
  const passwordHash = await hashPassword(input.password);
  const id = randomUUID();
  const now = deps.clock.now();

  try {
    deps.db
      .prepare(
        `INSERT INTO users (id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at)
         VALUES (?, ?, ?, 'user', 0, ?, ?, ?)`,
      )
      .run(id, email, passwordHash, input.termsVersion, now, now);
  } catch (error) {
    if (isEmailUniqueConstraintError(error)) {
      throw new AppError('EMAIL_TAKEN');
    }
    throw error;
  }

  const token = await signUserToken(id, deps.config.jwtSecret);

  return {
    token,
    user: {
      id,
      email,
      role: 'user',
      blocked: false,
    },
  };
}

export interface LoginUserDeps {
  db: Database.Database;
  config: AppConfig;
}

export async function loginUser(deps: LoginUserDeps, input: LoginBody): Promise<AuthResponse> {
  const email = normalizeEmail(input.email);
  const row = deps.db
    .prepare('SELECT id, email, password_hash, role, blocked FROM users WHERE email = ?')
    .get(email) as UserRow | undefined;

  if (!row) {
    await verifyDummyPassword(input.password);
    throw new AppError('BAD_CREDENTIALS');
  }

  const passwordValid = await verifyPassword(input.password, row.password_hash);
  if (!passwordValid) {
    throw new AppError('BAD_CREDENTIALS');
  }

  const token = await signUserToken(row.id, deps.config.jwtSecret);

  return {
    token,
    user: toPublicUser(row),
  };
}

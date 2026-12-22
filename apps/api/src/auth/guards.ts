import type { User } from '@kanaralert/shared';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../appErrors';
import { verifyUserToken } from './jwt';
import { findUserById } from './service';

const BEARER_RE = /^Bearer\s+(\S+)$/i;

function extractBearerToken(authorization: string | string[] | undefined): string | null {
  if (authorization === undefined) {
    return null;
  }
  if (typeof authorization !== 'string') {
    throw new AppError('UNAUTHENTICATED');
  }
  const match = BEARER_RE.exec(authorization.trim());
  if (!match || !match[1]) {
    throw new AppError('UNAUTHENTICATED');
  }
  return match[1];
}

/**
 * Zwraca zalogowanego użytkownika (rola i blokada zawsze z bazy) albo `null` dla gościa.
 *
 * Zachowanie dla tokenu nieważnego/wygasłego/usuniętego użytkownika:
 * - Brak nagłówka `Authorization` -> `null` (gość).
 * - Obecny nagłówek `Authorization` z nieważnym/wygasłym tokenem lub usuniętym kontem -> `401 UNAUTHENTICATED`,
 *   aby aplikacja (T17) mogła wylogować użytkownika po `401`.
 */
export async function optionalUser(request: FastifyRequest): Promise<User | null> {
  const token = extractBearerToken(request.headers.authorization);
  if (token === null) {
    return null;
  }

  const { userId } = await verifyUserToken(token, request.server.config.jwtSecret);
  const user = findUserById(request.server.db, userId);
  if (!user) {
    throw new AppError('UNAUTHENTICATED');
  }

  return user;
}

/**
 * Wymaga ważnego tokenu i istniejącego konta w bazie.
 * Nie blokuje zablokowanych kont (mogą one np. wywołać `/v1/auth/me`).
 */
export async function requireUser(request: FastifyRequest): Promise<User> {
  const user = await optionalUser(request);
  if (!user) {
    throw new AppError('UNAUTHENTICATED');
  }
  return user;
}

/**
 * Wymaga zalogowanego i niezablokowanego konta (do akcji zapisu w T10/T11: zgłoszenia, głosy).
 * Zablokowane konto dostaje `403 BLOCKED`.
 */
export async function requireActiveUser(request: FastifyRequest): Promise<User> {
  const user = await requireUser(request);
  if (user.blocked) {
    throw new AppError('BLOCKED');
  }
  return user;
}

/**
 * Wymaga konta z rolą `admin` (sprawdzaną w bazie przy każdym żądaniu).
 * Brak lub nieważny token -> `401 UNAUTHENTICATED`, zwykłe konto -> `403 FORBIDDEN`,
 * zablokowany admin -> `403 BLOCKED`.
 */
export async function requireAdmin(request: FastifyRequest): Promise<User> {
  const user = await requireUser(request);
  if (user.role !== 'admin') {
    throw new AppError('FORBIDDEN');
  }
  if (user.blocked) {
    throw new AppError('BLOCKED');
  }
  return user;
}

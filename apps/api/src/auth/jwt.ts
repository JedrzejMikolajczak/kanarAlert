import { SignJWT, jwtVerify } from 'jose';
import { AppError } from '../appErrors';

export const JWT_ALGORITHM = 'HS256' as const;
export const JWT_EXPIRATION = '7d' as const;

function encodeSecret(jwtSecret: string): Uint8Array {
  return new TextEncoder().encode(jwtSecret);
}

/**
 * Podpisuje JWT na 7 dni (zegar systemowy - wyjątek z sekcji 4 backlogu).
 * Token zawiera wyłącznie identyfikator użytkownika (`sub`), bez roli i e-maila.
 */
export async function signUserToken(userId: string, jwtSecret: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: JWT_ALGORITHM })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(JWT_EXPIRATION)
    .sign(encodeSecret(jwtSecret));
}

export async function verifyUserToken(
  token: string,
  jwtSecret: string,
): Promise<{ userId: string }> {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(jwtSecret), {
      algorithms: [JWT_ALGORITHM],
    });

    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new AppError('UNAUTHENTICATED');
    }

    return { userId: payload.sub };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError('UNAUTHENTICATED');
  }
}

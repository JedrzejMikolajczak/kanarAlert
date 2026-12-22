export type MobileEnvConfig = {
  readonly apiUrl: string | null;
  readonly useMocks: boolean;
  readonly apiUrlError: string | null;
};

function parseBooleanFlag(raw: string | undefined): boolean {
  if (!raw) {
    return false;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

export function normalizeApiUrl(raw: string | undefined): {
  apiUrl: string | null;
  error: string | null;
} {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) {
    return { apiUrl: null, error: 'missing' };
  }
  if (trimmed.includes('<') || trimmed.includes('>')) {
    return { apiUrl: null, error: 'placeholder' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { apiUrl: null, error: 'protocol' };
    }
    return {
      apiUrl: trimmed.replace(/\/+$/, ''),
      error: null,
    };
  } catch {
    return { apiUrl: null, error: 'invalid' };
  }
}

export function parseMobileEnv(input: {
  rawApiUrl?: string;
  rawUseMocks?: string;
}): MobileEnvConfig {
  const useMocks = parseBooleanFlag(input.rawUseMocks);
  const { apiUrl, error } = normalizeApiUrl(input.rawApiUrl);
  return {
    apiUrl,
    useMocks,
    apiUrlError: useMocks ? null : error,
  };
}

/**
 * Odczytuje zmienne EXPO_PUBLIC_* przez jawny zapis `process.env.EXPO_PUBLIC_*`,
 * wymagany przez Metro bundler do statycznego podstawienia wartości.
 * Źródło lokalne: plik `apps/mobile/.env`.
 */
export function readMobileEnv(): MobileEnvConfig {
  const rawApiUrl = process.env.EXPO_PUBLIC_API_URL;
  const rawUseMocks = process.env.EXPO_PUBLIC_USE_MOCKS;
  return parseMobileEnv({ rawApiUrl, rawUseMocks });
}

/**
 * Jedyny plik w apps/mobile, w którym wolno używać Date.now() oraz new Date().
 * Przesunięcie zegara jest liczone względem serverTime z GET /v1/config.
 * Bez połączenia przesunięcie wynosi 0; po powrocie serwera jest ponownie synchronizowane.
 */

export type AppClock = {
  nowMs: () => number;
  nowDate: () => Date;
  nowIso: () => string;
  getOffsetMs: () => number;
  isSynced: () => boolean;
  syncServerTime: (serverTimeIso: string) => boolean;
  reset: () => void;
  minutesUntil: (targetIso: string) => number | null;
  formatRelativeMinutes: (targetIso: string) => string | null;
  formatTimeHHMM: (isoString: string) => string | null;
};

export function createClock(getLocalNowMs: () => number = () => Date.now()): AppClock {
  let offsetMs = 0;
  let synced = false;

  const nowMs = (): number => getLocalNowMs() + offsetMs;

  const nowDate = (): Date => new Date(nowMs());

  const nowIso = (): string => nowDate().toISOString();

  const syncServerTime = (serverTimeIso: string): boolean => {
    const serverMs = Date.parse(serverTimeIso);
    if (Number.isNaN(serverMs)) {
      return false;
    }
    offsetMs = serverMs - getLocalNowMs();
    synced = true;
    return true;
  };

  const reset = (): void => {
    offsetMs = 0;
    synced = false;
  };

  const minutesUntil = (targetIso: string): number | null => {
    const targetMs = Date.parse(targetIso);
    if (Number.isNaN(targetMs)) {
      return null;
    }
    return Math.round((targetMs - nowMs()) / 60_000);
  };

  const formatRelativeMinutes = (targetIso: string): string | null => {
    const diffMin = minutesUntil(targetIso);
    if (diffMin === null) {
      return null;
    }
    if (diffMin === 0) {
      return 'teraz';
    }
    if (diffMin > 0) {
      return `za ${diffMin} min`;
    }
    return `${Math.abs(diffMin)} min temu`;
  };

  const formatTimeHHMM = (isoString: string): string | null => {
    const parsedMs = Date.parse(isoString);
    if (Number.isNaN(parsedMs)) {
      return null;
    }
    const date = new Date(parsedMs);
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
  };

  return {
    nowMs,
    nowDate,
    nowIso,
    getOffsetMs: () => offsetMs,
    isSynced: () => synced,
    syncServerTime,
    reset,
    minutesUntil,
    formatRelativeMinutes,
    formatTimeHHMM,
  };
}

export function addSecondsToIso(isoString: string, seconds: number): string {
  const baseMs = Date.parse(isoString);
  return new Date(baseMs + seconds * 1000).toISOString();
}

export const appClock = createClock();

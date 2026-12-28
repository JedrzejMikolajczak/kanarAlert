import { describe, expect, it, vi } from 'vitest';
import {
  MOBILE_TEXTS,
  type CreateIncidentBody,
  type Incident,
  type LatLon,
  type ReportSuggestionsResponse,
  type StopGroup,
} from '@kanaralert/shared';
import { ApiClientError } from '../../api/errors';
import { createPendingActionStore } from '../auth/pendingAction';
import {
  CLOCK_REWIND_TOLERANCE_MS,
  GPS_READING_MAX_AGE_MS,
  SUGGESTION_MAX_AGE_MS,
  SUGGESTION_SWAP_GUARD_MS,
} from './constants';
import { createReportSheetController } from './reportSheetFreshness';
import { createReportSubmitController } from './reportSubmitController';
import {
  createSuggestionsController,
  type ReportLocationInput,
} from './reportSuggestionsController';

const KAPONIERA_COORDS: LatLon = { lat: 52.4083, lon: 16.9125 };
// ~200 m na północ od Ronda Kaponiera (≥ SUGGESTION_INVALIDATE_DISTANCE_M = 150 m)
const MOVED_200M_COORDS: LatLon = { lat: 52.4101, lon: 16.9125 };

const STOP_KAPONIERA: StopGroup = {
  id: 'sg-kaponiera',
  name: 'Rondo Kaponiera',
  lat: KAPONIERA_COORDS.lat,
  lon: KAPONIERA_COORDS.lon,
  lines: ['5', '13', '16', '169'],
};

const STOP_TEATRALNY: StopGroup = {
  id: 'sg-most-teatralny',
  name: 'Most Teatralny',
  lat: MOVED_200M_COORDS.lat,
  lon: MOVED_200M_COORDS.lon,
  lines: ['8', '10', '16'],
};

const STOP_POLITECHNIKA: StopGroup = {
  id: 'sg-politechnika',
  name: 'Politechnika',
  lat: 52.4018,
  lon: 16.9502,
  lines: ['13', '16'],
};

const SUGGESTION_KAPONIERA: ReportSuggestionsResponse = {
  stop: STOP_KAPONIERA,
  lines: [{ line: '169', headsign: 'Os. Kopernika' }],
  suggestedLine: '169',
};

const SUGGESTION_TEATRALNY: ReportSuggestionsResponse = {
  stop: STOP_TEATRALNY,
  lines: [{ line: '8', headsign: 'Miłostowo' }],
  suggestedLine: '8',
};

function makeIncident(body: CreateIncidentBody): Incident {
  return {
    id: `inc-${body.stopGroupId}-${body.category}`,
    lat: KAPONIERA_COORDS.lat,
    lon: KAPONIERA_COORDS.lon,
    category: body.category,
    line: body.line,
    stopGroupId: body.stopGroupId,
    stopName:
      body.stopGroupId === STOP_TEATRALNY.id
        ? STOP_TEATRALNY.name
        : body.stopGroupId === STOP_POLITECHNIKA.id
          ? STOP_POLITECHNIKA.name
          : STOP_KAPONIERA.name,
    createdAt: '2026-12-16T15:30:00+01:00',
    expiresAt: '2026-12-16T15:50:00+01:00',
    status: 'active',
    confirms: 0,
    rejects: 0,
    myVote: null,
    isMine: true,
  };
}

function setupHarness(options?: {
  initialNow?: number;
  initialLocation?: ReportLocationInput;
  hasDemoLocation?: boolean;
  fetchSuggestions?: (coords: LatLon) => Promise<ReportSuggestionsResponse>;
  refreshLocation?: () => Promise<void>;
}) {
  let now = options?.initialNow ?? 1_000_000;
  let currentLocation: ReportLocationInput = options?.initialLocation ?? {
    coords: KAPONIERA_COORDS,
    status: 'granted',
    source: 'gps',
    gpsReadingAtMs: now,
  };
  const hasDemo = options?.hasDemoLocation ?? false;

  const sentBodies: CreateIncidentBody[] = [];
  const announcements: string[] = [];
  const fetchSuggestions = vi.fn(
    options?.fetchSuggestions ??
      (async (coords: LatLon) =>
        coords.lat > 52.4095 ? SUGGESTION_TEATRALNY : SUGGESTION_KAPONIERA),
  );
  const refreshLocation = vi.fn(
    options?.refreshLocation ??
      (async () => {
        if (currentLocation.source === 'gps' && currentLocation.coords) {
          currentLocation = {
            ...currentLocation,
            status: 'granted',
            gpsReadingAtMs: now,
          };
        }
      }),
  );
  const checkPermissionAndRefresh = vi.fn();

  const suggestionsController = createSuggestionsController({
    fetchSuggestions,
    nowMs: () => now,
  });

  const pendingStore = createPendingActionStore();
  let sheetControllerRef: ReturnType<typeof createReportSheetController> | null = null;

  const submitController = createReportSubmitController({
    createIncident: async (body) => {
      sentBodies.push(body);
      return makeIncident(body);
    },
    deleteIncident: vi.fn(async () => undefined),
    requireAuth: async (action) => {
      const res = await pendingStore.runImmediate(action);
      return res.status === 'ignored_duplicate' ? 'ignored_duplicate' : 'executed';
    },
    dismissPendingActionError: () => pendingStore.clearError(),
    nowMs: () => now,
    getCurrentCoords: () => currentLocation.coords,
    onIncidentCreated: vi.fn(),
    onIncidentDeleted: vi.fn(),
    onCloseSheet: () => {
      sheetControllerRef?.closeSheet({ force: true });
    },
    onAnnounce: (msg) => announcements.push(msg),
  });

  const sheetController = createReportSheetController({
    suggestionsController,
    submitController,
    nowMs: () => now,
    getLocation: () => currentLocation,
    hasDemoLocation: () => hasDemo,
    refreshLocation,
    checkPermissionAndRefresh,
    onAnnounce: (msg) => announcements.push(msg),
  });
  sheetControllerRef = sheetController;

  suggestionsController.subscribe((snap) => {
    sheetController.handleSuggestionSnapshot(snap);
  });

  return {
    getNow: () => now,
    setNow: (next: number) => {
      now = next;
    },
    advanceNow: (deltaMs: number) => {
      now += deltaMs;
    },
    setLocation: (next: ReportLocationInput) => {
      currentLocation = next;
    },
    getLocation: () => currentLocation,
    sentBodies,
    announcements,
    fetchSuggestions,
    refreshLocation,
    checkPermissionAndRefresh,
    suggestionsController,
    submitController,
    sheetController,
    dispose: () => {
      sheetController.dispose();
      submitController.dispose();
      suggestionsController.dispose();
    },
  };
}

describe('reportSheetFreshness (T31)', () => {
  it('świeża podpowiedź nadal wysyła zgłoszenie dokładnie w 2 dotknięciach', async () => {
    const h = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
    });

    await h.suggestionsController.syncLocation(h.getLocation());
    h.advanceNow(10_000);

    // 1. dotknięcie: „Zgłoś”
    h.sheetController.openSheet();
    expect(h.sheetController.getState().draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);
    expect(h.sheetController.getState().isDraftStale).toBe(false);

    // 2. dotknięcie: kafelek kategorii -> natychmiastowe wysłanie
    const outcome = await h.sheetController.handleCategoryTap('ticket_control');
    expect(outcome).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'ticket_control', stopGroupId: STOP_KAPONIERA.id, line: '169' },
    ]);
    expect(h.sheetController.getState().isSheetOpen).toBe(false);

    h.dispose();
  });

  it('arkusz otwarty dłużej niż 3 min automatycznie odświeża nieświeżą podpowiedź i ogłasza zmianę', async () => {
    let call = 0;
    const h = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
      fetchSuggestions: async () => {
        call += 1;
        return call === 1 ? SUGGESTION_KAPONIERA : SUGGESTION_TEATRALNY;
      },
    });

    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();
    expect(h.sheetController.getState().draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);

    // Po 1 min nadal świeże — nic się nie podmienia
    h.advanceNow(60_000);
    await h.sheetController.checkOpenSheetFreshness();
    expect(h.sheetController.getState().draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);
    expect(h.fetchSuggestions).toHaveBeenCalledTimes(1);

    // Po przekroczeniu SUGGESTION_MAX_AGE_MS (3 min) podpowiedź przestaje być świeża i odświeża się
    h.advanceNow(SUGGESTION_MAX_AGE_MS);
    await h.sheetController.checkOpenSheetFreshness();

    const state = h.sheetController.getState();
    expect(state.draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);
    expect(state.draft.selectedLine).toBe('8');
    expect(state.draft.suggestionNotice).toBe(MOBILE_TEXTS.report.stopUpdatedNotice);
    expect(state.isDraftStale).toBe(false);
    expect(h.announcements.some((a) => a.includes('Most Teatralny'))).toBe(true);

    h.dispose();
  });

  it('przesunięcie o 200 m przy otwartym arkuszu odświeża przystanek i linię', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();
    expect(h.sheetController.getState().draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);

    // Przesunięcie o ~200 m po 20 s ze świeżym odczytem GPS
    h.advanceNow(20_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });

    await h.sheetController.checkOpenSheetFreshness();

    const state = h.sheetController.getState();
    expect(state.draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);
    expect(state.draft.selectedLine).toBe('8');
    expect(state.draft.suggestionNotice).toBe(MOBILE_TEXTS.report.stopUpdatedNotice);
    expect(h.announcements.some((a) => a.includes('Most Teatralny'))).toBe(true);

    h.dispose();
  });

  it('dotknięcie kafelka tuż po podmianie (< 1 s) nie wysyła; po 1 s wysyła nowy przystanek', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Przesunięcie o 200 m -> podmiana przystanku
    h.advanceNow(10_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });
    await h.sheetController.checkOpenSheetFreshness();
    expect(h.sheetController.getState().draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);

    // Dotknięcie 400 ms po podmianie -> zablokowane osłoną 1 s
    h.advanceNow(400);
    const blocked = await h.sheetController.handleCategoryTap('ticket_control');
    expect(blocked).toBe('blocked_swap_guard');
    expect(h.sentBodies).toHaveLength(0);
    expect(h.sheetController.getState().isSheetOpen).toBe(true);

    // Po przekroczeniu 1 s od podmiany drugie dotknięcie wysyła zaktualizowany przystanek
    h.advanceNow(SUGGESTION_SWAP_GUARD_MS);
    const sent = await h.sheetController.handleCategoryTap('ticket_control');
    expect(sent).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'ticket_control', stopGroupId: STOP_TEATRALNY.id, line: '8' },
    ]);

    h.dispose();
  });

  it('dotknięcie kafelka przy nieświeżej podpowiedzi nie wysyła starego przystanku i blokuje podwójne dotknięcie', async () => {
    let resolveSecondFetch!: (res: ReportSuggestionsResponse) => void;
    let callCount = 0;

    const h = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
      fetchSuggestions: () => {
        callCount += 1;
        if (callCount === 1) {
          return Promise.resolve(SUGGESTION_KAPONIERA);
        }
        return new Promise<ReportSuggestionsResponse>((resolve) => {
          resolveSecondFetch = resolve;
        });
      },
    });

    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Podpowiedź staje się nieświeża (upłynęły > 3 min), użytkownik od razu dotyka kafelka
    h.advanceNow(SUGGESTION_MAX_AGE_MS + 5_000);

    const firstTapPromise = h.sheetController.handleCategoryTap('breakdown');
    // Szybkie drugie dotknięcie w trakcie odświeżania -> zablokowane synchronicznie
    const secondTapDuringRefresh = await h.sheetController.handleCategoryTap('breakdown');
    expect(secondTapDuringRefresh).toBe('blocked_duplicate');
    expect(h.sentBodies).toHaveLength(0);
    expect(h.fetchSuggestions).toHaveBeenCalledTimes(2);

    // Serwer zwraca aktualny przystanek
    resolveSecondFetch(SUGGESTION_TEATRALNY);
    const firstTapResult = await firstTapPromise;
    expect(firstTapResult).toBe('refreshed_stale');
    expect(h.sentBodies).toHaveLength(0);
    expect(h.sheetController.getState().draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);

    // Dotknięcie tuż po odświeżeniu (np. spóźniony podwójny klik po 200 ms) nadal zablokowane osłoną 1 s
    h.advanceNow(200);
    const tapRightAfterRefresh = await h.sheetController.handleCategoryTap('breakdown');
    expect(tapRightAfterRefresh).toBe('blocked_swap_guard');
    expect(h.sentBodies).toHaveLength(0);

    // Świadome dotknięcie po > 1 s wysyła dokładnie jedno zgłoszenie z nowym przystankiem
    h.advanceNow(SUGGESTION_SWAP_GUARD_MS);
    const finalTap = await h.sheetController.handleCategoryTap('breakdown');
    expect(finalTap).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'breakdown', stopGroupId: STOP_TEATRALNY.id, line: '8' },
    ]);

    h.dispose();
  });

  it('ręcznie wybrany przystanek: nic go nie zmienia i nic nie blokuje wysłania nawet po czasie i przesunięciu', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    h.sheetController.selectStop(STOP_POLITECHNIKA);
    expect(h.sheetController.getState().draft.isManualStop).toBe(true);

    // Mija 10 minut i użytkownik przemieszcza się o 200 m
    h.advanceNow(10 * 60_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });

    await h.sheetController.checkOpenSheetFreshness();
    expect(h.sheetController.getState().draft.selectedStop?.id).toBe(STOP_POLITECHNIKA.id);
    expect(h.sheetController.getState().isDraftStale).toBe(false);

    const outcome = await h.sheetController.handleCategoryTap('crowding');
    expect(outcome).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'crowding', stopGroupId: STOP_POLITECHNIKA.id, line: null },
    ]);

    h.dispose();
  });

  it('ręcznie wybrana linia obsługiwana przez nowy przystanek: podmienia przystanek, zachowuje linię i nakłada osłonę 1 s', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Linia 16 jeździ zarówno z Ronda Kaponiera, jak i z Mostu Teatralnego
    h.sheetController.selectLine('16');
    expect(h.sheetController.getState().draft.isManualLine).toBe(true);
    expect(h.sheetController.getState().draft.isManualStop).toBe(false);
    expect(h.sheetController.getState().draft.selectedLine).toBe('16');

    // Mija 5 minut i użytkownik przemieszcza się o 200 m na Most Teatralny (suggestedLine: '8')
    h.advanceNow(5 * 60_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });

    await h.sheetController.checkOpenSheetFreshness();
    const state = h.sheetController.getState();
    expect(state.draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);
    expect(state.draft.selectedLine).toBe('16');
    expect(state.draft.isManualLine).toBe(true);
    expect(state.draft.suggestionNotice).toBe(MOBILE_TEXTS.report.stopUpdatedNotice);
    expect(h.announcements.some((a) => a.includes('Most Teatralny'))).toBe(true);

    // Dotknięcie tuż po podmianie (< 1 s) jest zablokowane osłoną 1 s
    h.advanceNow(300);
    expect(await h.sheetController.handleCategoryTap('delay_detour')).toBe('blocked_swap_guard');
    expect(h.sentBodies).toHaveLength(0);

    // Po 1 s dotknięcie wysyła nowy przystanek z ręcznie wybraną linią 16
    h.advanceNow(SUGGESTION_SWAP_GUARD_MS);
    expect(await h.sheetController.handleCategoryTap('delay_detour')).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'delay_detour', stopGroupId: STOP_TEATRALNY.id, line: '16' },
    ]);

    h.dispose();
  });

  it('ręcznie wybrane „bez linii” nie zamraża przystanku i nie przywraca podpowiedzianej linii', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Użytkownik usuwa linię (⊗ / „bez linii”)
    h.sheetController.selectLine(null);
    expect(h.sheetController.getState().draft.selectedLine).toBeNull();
    expect(h.sheetController.getState().draft.isManualLine).toBe(true);

    // Przesunięcie o 200 m na Most Teatralny (gdzie suggestedLine to '8')
    h.advanceNow(30_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });

    await h.sheetController.checkOpenSheetFreshness();
    const state = h.sheetController.getState();
    expect(state.draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);
    expect(state.draft.selectedLine).toBeNull();
    expect(state.draft.isManualLine).toBe(true);
    expect(state.draft.suggestionNotice).toBe(MOBILE_TEXTS.report.stopUpdatedNotice);

    // Osłona 1 s działa, a po 1 s wysyła nowy przystanek bez linii
    h.advanceNow(400);
    expect(await h.sheetController.handleCategoryTap('crowding')).toBe('blocked_swap_guard');
    h.advanceNow(SUGGESTION_SWAP_GUARD_MS);
    expect(await h.sheetController.handleCategoryTap('crowding')).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'crowding', stopGroupId: STOP_TEATRALNY.id, line: null },
    ]);

    h.dispose();
  });

  it('ręcznie wybrana linia nieobsługiwana przez nowy przystanek: nie zmienia linii, blokuje pierwsze dotknięcie i daje wyjście', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Linia 13 obsługuje Rondo Kaponiera, ale NIE obsługuje Mostu Teatralnego (lines: ['8', '10', '16'])
    h.sheetController.selectLine('13');

    // Przesunięcie o 200 m -> automatyczne odświeżenie wykrywa konflikt
    h.advanceNow(5 * 60_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });
    await h.sheetController.checkOpenSheetFreshness();

    const afterRefresh = h.sheetController.getState();
    expect(afterRefresh.draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);
    expect(afterRefresh.draft.selectedLine).toBe('13');
    expect(afterRefresh.draft.pendingStopConflict?.stop.id).toBe(STOP_TEATRALNY.id);
    expect(afterRefresh.draft.suggestionNotice).toContain('Most Teatralny');
    expect(afterRefresh.draft.suggestionNotice).toContain('13');

    // 1. dotknięcie kafelka nic nie wysyła i jasno komunikuje niezgodność
    h.advanceNow(2_000);
    const firstTap = await h.sheetController.handleCategoryTap('delay_detour');
    expect(firstTap).toBe('blocked_line_conflict');
    expect(h.sentBodies).toHaveLength(0);

    // Szybkie podwójne dotknięcie (< 1 s) też nie wysyła
    h.advanceNow(300);
    expect(await h.sheetController.handleCategoryTap('delay_detour')).toBe('blocked_swap_guard');
    expect(h.sentBodies).toHaveLength(0);

    // Świadome kolejne dotknięcie po > 1 s prowadzi do wysłania
    h.advanceNow(SUGGESTION_SWAP_GUARD_MS);
    const secondTap = await h.sheetController.handleCategoryTap('delay_detour');
    expect(secondTap).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'delay_detour', stopGroupId: STOP_KAPONIERA.id, line: '13' },
    ]);

    h.dispose();
  });

  it('konflikt ręcznej linii można też rozwiązać przez „×” (usuń linię) lub „Zmień” (przystanek/linia)', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();
    h.sheetController.selectLine('13');

    h.advanceNow(5 * 60_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });
    await h.sheetController.checkOpenSheetFreshness();
    expect(h.sheetController.getState().draft.pendingStopConflict?.stop.id).toBe(STOP_TEATRALNY.id);

    // Usunięcie linii rozwiązuje konflikt i przechodzi na aktualny przystanek Most Teatralny
    h.sheetController.selectLine(null);
    const afterClearLine = h.sheetController.getState();
    expect(afterClearLine.draft.pendingStopConflict).toBeNull();
    expect(afterClearLine.draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);
    expect(afterClearLine.draft.selectedLine).toBeNull();

    h.advanceNow(SUGGESTION_SWAP_GUARD_MS + 100);
    expect(await h.sheetController.handleCategoryTap('breakdown')).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'breakdown', stopGroupId: STOP_TEATRALNY.id, line: null },
    ]);

    h.dispose();
  });

  it('nieświeża podpowiedź + dotknięcie kafelka przy ręcznej linii (bez wcześniejszego ticku) nie wysyła po cichu starego przystanku', async () => {
    // Wariant A: nowy przystanek obsługuje ręcznie wybraną linię 16
    const hCompat = setupHarness();
    await hCompat.suggestionsController.syncLocation(hCompat.getLocation());
    hCompat.sheetController.openSheet();
    hCompat.sheetController.selectLine('16');

    hCompat.advanceNow(5 * 60_000);
    hCompat.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: hCompat.getNow(),
    });

    // Użytkownik dotyka kafelka od razu, zanim zadziałał interwał
    const firstCompat = await hCompat.sheetController.handleCategoryTap('ticket_control');
    expect(firstCompat).toBe('refreshed_stale');
    expect(hCompat.sentBodies).toHaveLength(0);
    expect(hCompat.sheetController.getState().draft.selectedStop?.id).toBe(STOP_TEATRALNY.id);
    expect(hCompat.sheetController.getState().draft.selectedLine).toBe('16');

    hCompat.advanceNow(SUGGESTION_SWAP_GUARD_MS + 100);
    expect(await hCompat.sheetController.handleCategoryTap('ticket_control')).toBe('submitted');
    expect(hCompat.sentBodies).toEqual([
      { category: 'ticket_control', stopGroupId: STOP_TEATRALNY.id, line: '16' },
    ]);
    hCompat.dispose();

    // Wariant B: nowy przystanek NIE obsługuje ręcznie wybranej linii 13
    const hConflict = setupHarness();
    await hConflict.suggestionsController.syncLocation(hConflict.getLocation());
    hConflict.sheetController.openSheet();
    hConflict.sheetController.selectLine('13');

    hConflict.advanceNow(5 * 60_000);
    hConflict.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: hConflict.getNow(),
    });

    const firstConflict = await hConflict.sheetController.handleCategoryTap('ticket_control');
    expect(firstConflict).toBe('blocked_line_conflict');
    expect(hConflict.sentBodies).toHaveLength(0);
    expect(hConflict.sheetController.getState().draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);
    expect(hConflict.sheetController.getState().draft.selectedLine).toBe('13');
    expect(hConflict.sheetController.getState().draft.suggestionNotice).toContain('Most Teatralny');

    // Wybór ręcznego przystanku obsługującego linię 13 („Zmień”) zachowuje linię i od razu wysyła
    hConflict.sheetController.selectStop(STOP_POLITECHNIKA);
    expect(hConflict.sheetController.getState().draft.selectedLine).toBe('13');
    expect(await hConflict.sheetController.handleCategoryTap('ticket_control')).toBe('submitted');
    expect(hConflict.sentBodies).toEqual([
      { category: 'ticket_control', stopGroupId: STOP_POLITECHNIKA.id, line: '13' },
    ]);
    hConflict.dispose();
  });

  it('przy ręcznej linii brak sieci, utrata GPS i stop: null nie wysyłają starego przystanku i zachowują linię z komunikatem', async () => {
    // 1) Brak sieci przy ręcznej linii 13
    let offline = false;
    const hNet = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
      fetchSuggestions: async () => {
        if (offline) {
          throw new ApiClientError({ kind: 'network', message: MOBILE_TEXTS.errors.network });
        }
        return SUGGESTION_KAPONIERA;
      },
    });
    await hNet.suggestionsController.syncLocation(hNet.getLocation());
    hNet.sheetController.openSheet();
    hNet.sheetController.selectLine('13');

    offline = true;
    hNet.advanceNow(SUGGESTION_MAX_AGE_MS + 10_000);
    expect(await hNet.sheetController.handleCategoryTap('crowding')).toBe('refresh_failed');
    expect(hNet.sentBodies).toHaveLength(0);
    expect(hNet.sheetController.getState().isDraftStale).toBe(true);
    expect(hNet.sheetController.getState().draft.selectedLine).toBe('13');
    hNet.dispose();

    // 2) Utrata GPS (denied) przy ręcznej linii 13
    const hGps = setupHarness();
    await hGps.suggestionsController.syncLocation(hGps.getLocation());
    hGps.sheetController.openSheet();
    hGps.sheetController.selectLine('13');

    hGps.advanceNow(GPS_READING_MAX_AGE_MS + 5_000);
    hGps.setLocation({ coords: null, status: 'denied', source: 'none', gpsReadingAtMs: null });

    expect(await hGps.sheetController.handleCategoryTap('crowding')).toBe('refresh_failed');
    expect(hGps.sentBodies).toHaveLength(0);
    expect(hGps.sheetController.getState().isDraftStale).toBe(true);
    expect(hGps.sheetController.getState().draft.selectedLine).toBe('13');
    hGps.dispose();

    // 3) stop: null po odświeżeniu przy ręcznej linii 13
    let call = 0;
    const hEmpty = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
      fetchSuggestions: async () => {
        call += 1;
        return call === 1 ? SUGGESTION_KAPONIERA : { stop: null, lines: [], suggestedLine: null };
      },
    });
    await hEmpty.suggestionsController.syncLocation(hEmpty.getLocation());
    hEmpty.sheetController.openSheet();
    hEmpty.sheetController.selectLine('13');

    hEmpty.advanceNow(SUGGESTION_MAX_AGE_MS + 10_000);
    await hEmpty.sheetController.checkOpenSheetFreshness();

    const state = hEmpty.sheetController.getState();
    expect(state.draft.selectedStop).toBeNull();
    expect(state.draft.selectedLine).toBe('13');
    expect(state.draft.isManualLine).toBe(true);
    expect(state.draft.suggestionNotice).toContain('13');

    // Ręczny wybór Politechniki (obsługuje linię 13) zachowuje wybraną linię 13
    hEmpty.sheetController.selectStop(STOP_POLITECHNIKA);
    expect(hEmpty.sheetController.getState().draft.selectedLine).toBe('13');
    expect(await hEmpty.sheetController.handleCategoryTap('crowding')).toBe('submitted');
    expect(hEmpty.sentBodies).toEqual([
      { category: 'crowding', stopGroupId: STOP_POLITECHNIKA.id, line: '13' },
    ]);
    hEmpty.dispose();
  });

  it('otwarta wyszukiwarka przystanku nie zostaje nadpisana przez odświeżenie podpowiedzi', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    h.sheetController.openStopPicker();
    h.sheetController.markStopSearchInteracted();

    h.advanceNow(SUGGESTION_MAX_AGE_MS + 10_000);
    h.setLocation({
      coords: MOVED_200M_COORDS,
      status: 'granted',
      source: 'gps',
      gpsReadingAtMs: h.getNow(),
    });

    await h.sheetController.checkOpenSheetFreshness();
    const state = h.sheetController.getState();
    expect(state.draft.isStopPickerOpen).toBe(true);
    expect(state.draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);

    h.dispose();
  });

  it('brak sieci przy nieświeżej podpowiedzi nie wysyła starego przystanku i pozwala wyjść przez wybór ręczny', async () => {
    let offline = false;
    const h = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
      fetchSuggestions: async () => {
        if (offline) {
          throw new ApiClientError({ kind: 'network', message: MOBILE_TEXTS.errors.network });
        }
        return SUGGESTION_KAPONIERA;
      },
    });

    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Utrata sieci i upływ > 3 min
    offline = true;
    h.advanceNow(SUGGESTION_MAX_AGE_MS + 10_000);

    const tapOffline = await h.sheetController.handleCategoryTap('ticket_control');
    expect(tapOffline).toBe('refresh_failed');
    expect(h.sentBodies).toHaveLength(0);
    expect(h.sheetController.getState().isDraftStale).toBe(true);
    expect(h.sheetController.getState().draftRefreshError).not.toBeNull();
    expect(h.sheetController.getState().isRefreshingDraft).toBe(false);

    // Użytkownik nie jest w pułapce — wybór ręczny od razu zdejmuje blokadę
    h.sheetController.selectStop(STOP_POLITECHNIKA);
    expect(h.sheetController.getState().isDraftStale).toBe(false);
    expect(h.sheetController.getState().draftRefreshError).toBeNull();

    const tapManual = await h.sheetController.handleCategoryTap('ticket_control');
    expect(tapManual).toBe('submitted');
    expect(h.sentBodies).toEqual([
      { category: 'ticket_control', stopGroupId: STOP_POLITECHNIKA.id, line: null },
    ]);

    h.dispose();
  });

  it('utrata GPS (denied) przy przeterminowanym odczycie nie zawiesza arkusza i daje wyjście przez wybór ręczny', async () => {
    const h = setupHarness();
    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Mija > 2 min i uprawnienie GPS zostaje odebrane
    h.advanceNow(GPS_READING_MAX_AGE_MS + 5_000);
    h.setLocation({
      coords: null,
      status: 'denied',
      source: 'none',
      gpsReadingAtMs: null,
    });

    const tapNoGps = await h.sheetController.handleCategoryTap('danger');
    expect(tapNoGps).toBe('refresh_failed');
    expect(h.sentBodies).toHaveLength(0);
    expect(h.sheetController.getState().isDraftStale).toBe(true);
    expect(h.sheetController.getState().isRefreshingDraft).toBe(false);

    // Wybór ręczny działa natychmiast
    h.sheetController.selectStop(STOP_POLITECHNIKA);
    const tapManual = await h.sheetController.handleCategoryTap('danger');
    expect(tapManual).toBe('submitted');
    expect(h.sentBodies).toHaveLength(1);

    h.dispose();
  });

  it('cofnięcie zegara demo o ponad CLOCK_REWIND_TOLERANCE_MS unieważnia podpowiedź i wymusza odświeżenie', async () => {
    const h = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
      fetchSuggestions: async () => SUGGESTION_KAPONIERA,
    });

    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    // Zegar cofa się po restarcie serwera demo
    h.advanceNow(-(CLOCK_REWIND_TOLERANCE_MS + 10_000));

    const firstTap = await h.sheetController.handleCategoryTap('vehicle_fault');
    expect(firstTap).toBe('refreshed_stale');
    expect(h.sentBodies).toHaveLength(0);
    expect(h.sheetController.getState().draft.suggestionNotice).toBe(
      MOBILE_TEXTS.report.stopVerifiedNotice,
    );

    // Po > 1 s kolejne dotknięcie wysyła
    h.advanceNow(SUGGESTION_SWAP_GUARD_MS + 100);
    const secondTap = await h.sheetController.handleCategoryTap('vehicle_fault');
    expect(secondTap).toBe('submitted');
    expect(h.sentBodies).toHaveLength(1);

    h.dispose();
  });

  it('gdy po odświeżeniu nie ma już przystanku w pobliżu (stop: null), czyści stary przystanek pod ręczny wybór', async () => {
    let call = 0;
    const h = setupHarness({
      hasDemoLocation: true,
      initialLocation: {
        coords: KAPONIERA_COORDS,
        status: 'granted',
        source: 'demo',
        gpsReadingAtMs: null,
      },
      fetchSuggestions: async () => {
        call += 1;
        if (call === 1) {
          return SUGGESTION_KAPONIERA;
        }
        return { stop: null, lines: [], suggestedLine: null };
      },
    });

    await h.suggestionsController.syncLocation(h.getLocation());
    h.sheetController.openSheet();

    h.advanceNow(SUGGESTION_MAX_AGE_MS + 5_000);
    await h.sheetController.checkOpenSheetFreshness();

    const state = h.sheetController.getState();
    expect(state.draft.selectedStop).toBeNull();
    expect(state.draft.suggestionNotice).toBe(MOBILE_TEXTS.report.noNearbyStopAfterRefreshHint);

    h.dispose();
  });
});

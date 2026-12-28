import { describe, expect, it } from 'vitest';
import type { ReportSuggestionsResponse, StopGroup } from '@kanaralert/shared';
import { PENDING_REPORT_MAX_AGE_MS } from './constants';
import {
  applyLateSuggestionToDraft,
  applyRefreshedSuggestionToDraft,
  createDraftFromSuggestion,
  isDraftInSwapGuardWindow,
  isDraftSuggestionFresh,
  isPendingReportStale,
  markStopSearchInteracted,
  selectLineManually,
  selectStopManually,
  setStopPickerOpen,
} from './reportDraft';

const STOP_KAPONIERA: StopGroup = {
  id: 'sg-kaponiera',
  name: 'Rondo Kaponiera',
  lat: 52.4083,
  lon: 16.9125,
  lines: ['5', '13', '16'],
};

const STOP_POLITECHNIKA: StopGroup = {
  id: 'sg-politechnika',
  name: 'Politechnika',
  lat: 52.4018,
  lon: 16.9502,
  lines: ['13', '16'],
};

const STOP_LAWICA: StopGroup = {
  id: 'sg-lawica',
  name: 'Port Lotniczy Ławica',
  lat: 52.4148,
  lon: 16.8351,
  lines: ['159'],
};

const SUGGESTION_KAPONIERA: ReportSuggestionsResponse = {
  stop: STOP_KAPONIERA,
  lines: [{ line: '5', headsign: 'Górczyn PKM' }],
  suggestedLine: '5',
};

const SUGGESTION_POLITECHNIKA: ReportSuggestionsResponse = {
  stop: STOP_POLITECHNIKA,
  lines: [{ line: '16', headsign: 'Os. Sobieskiego' }],
  suggestedLine: '16',
};

describe('reportDraft', () => {
  it('inicjalizuje szkic z podpowiedzi (w tym dopuszcza suggestedLine: null)', () => {
    const withLine = createDraftFromSuggestion(SUGGESTION_KAPONIERA, {
      lat: STOP_KAPONIERA.lat,
      lon: STOP_KAPONIERA.lon,
    });
    expect(withLine.selectedStop?.id).toBe('sg-kaponiera');
    expect(withLine.selectedLine).toBe('5');

    const withoutLine = createDraftFromSuggestion(
      { stop: STOP_KAPONIERA, lines: [], suggestedLine: null },
      { lat: STOP_KAPONIERA.lat, lon: STOP_KAPONIERA.lon },
    );
    expect(withoutLine.selectedStop?.id).toBe('sg-kaponiera');
    expect(withoutLine.selectedLine).toBeNull();
  });

  it('spóźniona podpowiedź nie podmienia już widocznego przystanku ani ręcznego wyboru', () => {
    const shown = createDraftFromSuggestion(SUGGESTION_KAPONIERA, null);
    const afterLate = applyLateSuggestionToDraft(shown, SUGGESTION_POLITECHNIKA, null);
    expect(afterLate.selectedStop?.id).toBe('sg-kaponiera');
    expect(afterLate.selectedLine).toBe('5');

    // Jeśli użytkownik otworzył wybór przystanku przy pustym szkicu, spóźniona podpowiedź też nie przerywa
    const emptyAndPicking = setStopPickerOpen(createDraftFromSuggestion(null, null), true);
    const afterLatePicking = applyLateSuggestionToDraft(
      emptyAndPicking,
      SUGGESTION_POLITECHNIKA,
      null,
    );
    expect(afterLatePicking.selectedStop).toBeNull();

    // Gdy użytkownik dotknął pola wyszukiwania albo zaczął wpisywać nazwę przystanku,
    // spóźniona podpowiedź NIE może zabrać wyszukiwarki spod palca
    const emptyAndTyping = markStopSearchInteracted(createDraftFromSuggestion(null, null));
    const afterLateTyping = applyLateSuggestionToDraft(
      emptyAndTyping,
      SUGGESTION_POLITECHNIKA,
      null,
    );
    expect(afterLateTyping.selectedStop).toBeNull();
    expect(afterLateTyping.hasUserInteractedWithStopSearch).toBe(true);

    // Gdy arkusz był pusty (ładował się) i użytkownik niczego nie dotykał, podpowiedź może się pojawić
    const emptyIdle = createDraftFromSuggestion(null, null);
    const filled = applyLateSuggestionToDraft(emptyIdle, SUGGESTION_POLITECHNIKA, null);
    expect(filled.selectedStop?.id).toBe('sg-politechnika');
    expect(filled.selectedLine).toBe('16');
  });

  it('po ręcznej zmianie przystanku usuwa linię, która tam nie jeździ, i zachowuje pasującą', () => {
    // Linia 5 jeździ z Kaponiery, ale nie z Ławicy -> reset do null
    const draftWith5 = createDraftFromSuggestion(SUGGESTION_KAPONIERA, null);
    const afterLawica = selectStopManually(draftWith5, STOP_LAWICA);
    expect(afterLawica.selectedStop?.id).toBe('sg-lawica');
    expect(afterLawica.selectedLine).toBeNull();
    expect(afterLawica.isManualStop).toBe(true);

    // Linia 13 jeździ z Kaponiery i z Politechniki -> zostaje 13
    const draftWith13 = selectLineManually(draftWith5, '13');
    const afterPolitechnika = selectStopManually(draftWith13, STOP_POLITECHNIKA);
    expect(afterPolitechnika.selectedStop?.id).toBe('sg-politechnika');
    expect(afterPolitechnika.selectedLine).toBe('13');
  });

  it('pozwala dodać i usunąć linię oraz odrzuca linię nieobsługującą przystanku', () => {
    const draft = createDraftFromSuggestion(SUGGESTION_KAPONIERA, null);
    const cleared = selectLineManually(draft, null);
    expect(cleared.selectedLine).toBeNull();

    const invalid = selectLineManually(cleared, '159');
    expect(invalid.selectedLine).toBeNull();

    const valid = selectLineManually(cleared, '16');
    expect(valid.selectedLine).toBe('16');
  });

  it('wykrywa przeterminowane położenie po długim logowaniu gościa dla podpowiedzi GPS', () => {
    const start = 1_000_000;
    const coords = { lat: STOP_KAPONIERA.lat, lon: STOP_KAPONIERA.lon };

    // W limicie 2 min i w tym samym miejscu -> świeże
    expect(
      isPendingReportStale({
        initiatedAtMs: start,
        nowMs: start + 60_000,
        isManualStop: false,
        initiatedCoords: coords,
        currentCoords: coords,
      }),
    ).toBe(false);

    // Po ponad 2 min -> przeterminowane
    expect(
      isPendingReportStale({
        initiatedAtMs: start,
        nowMs: start + PENDING_REPORT_MAX_AGE_MS + 1,
        isManualStop: false,
        initiatedCoords: coords,
        currentCoords: coords,
      }),
    ).toBe(true);

    // Użytkownik odjechał ≥ 150 m w trakcie logowania -> przeterminowane
    expect(
      isPendingReportStale({
        initiatedAtMs: start,
        nowMs: start + 20_000,
        isManualStop: false,
        initiatedCoords: coords,
        currentCoords: { lat: 52.411, lon: 16.9125 },
      }),
    ).toBe(true);

    // Ręcznie wybrany przystanek nie zależy od GPS -> nie jest przeterminowany
    expect(
      isPendingReportStale({
        initiatedAtMs: start,
        nowMs: start + PENDING_REPORT_MAX_AGE_MS + 60_000,
        isManualStop: true,
        initiatedCoords: null,
        currentCoords: { lat: 52.411, lon: 16.9125 },
      }),
    ).toBe(false);
  });

  it('sprawdza świeżość szkicu i okno ochronne po podmianie podpowiedzi', () => {
    const start = 1_000_000;
    const coords = { lat: STOP_KAPONIERA.lat, lon: STOP_KAPONIERA.lon };
    const meta = {
      fetchedAtMs: start,
      fetchedCoords: coords,
      fetchedSource: 'gps' as const,
      fetchedGpsReadingAtMs: start,
    };
    const draft = createDraftFromSuggestion(SUGGESTION_KAPONIERA, coords, meta);

    // Świeża podpowiedź
    expect(
      isDraftSuggestionFresh(
        draft,
        { coords, status: 'granted', source: 'gps', gpsReadingAtMs: start },
        start + 30_000,
      ),
    ).toBe(true);

    // Przesunięcie o ~200 m -> nieświeża
    expect(
      isDraftSuggestionFresh(
        draft,
        {
          coords: { lat: 52.4101, lon: 16.9125 },
          status: 'granted',
          source: 'gps',
          gpsReadingAtMs: start + 30_000,
        },
        start + 30_000,
      ),
    ).toBe(false);

    // Podmiana przystanku ustawia osłonę 1 s i spokojny komunikat
    const swapped = applyRefreshedSuggestionToDraft(
      draft,
      SUGGESTION_POLITECHNIKA,
      {
        fetchedAtMs: start + 30_000,
        fetchedCoords: { lat: STOP_POLITECHNIKA.lat, lon: STOP_POLITECHNIKA.lon },
        fetchedSource: 'gps',
        fetchedGpsReadingAtMs: start + 30_000,
      },
      start + 30_000,
    );
    expect(swapped.changed).toBe(true);
    expect(swapped.draft.selectedStop?.id).toBe(STOP_POLITECHNIKA.id);
    expect(swapped.draft.suggestionNotice).toBeTruthy();
    expect(isDraftInSwapGuardWindow(swapped.draft, start + 30_500)).toBe(true);
    expect(isDraftInSwapGuardWindow(swapped.draft, start + 31_000)).toBe(false);

    // Ręczny wybór samej linii NIE zamraża przystanku: nowy przystanek obsługujący linię 13 podmienia przystanek z zachowaniem linii
    const manualLine = selectLineManually(swapped.draft, '13');
    expect(isDraftInSwapGuardWindow(manualLine, start + 30_100)).toBe(false);
    const afterStopSwapWithManualLine = applyRefreshedSuggestionToDraft(
      manualLine,
      SUGGESTION_KAPONIERA,
      meta,
      start + 30_200,
    );
    expect(afterStopSwapWithManualLine.changed).toBe(true);
    expect(afterStopSwapWithManualLine.draft.selectedStop?.id).toBe(STOP_KAPONIERA.id);
    expect(afterStopSwapWithManualLine.draft.selectedLine).toBe('13');
    expect(afterStopSwapWithManualLine.draft.isManualLine).toBe(true);
    expect(isDraftInSwapGuardWindow(afterStopSwapWithManualLine.draft, start + 30_500)).toBe(true);

    // Ręczny wybór PRZYSTANKU zamraża przystanek i znosi osłonę
    const manualStop = selectStopManually(afterStopSwapWithManualLine.draft, STOP_POLITECHNIKA);
    expect(isDraftInSwapGuardWindow(manualStop, start + 30_600)).toBe(false);
    const afterManualStopAttempt = applyRefreshedSuggestionToDraft(
      manualStop,
      SUGGESTION_KAPONIERA,
      meta,
      start + 30_700,
    );
    expect(afterManualStopAttempt.changed).toBe(false);
    expect(afterManualStopAttempt.draft.selectedStop?.id).toBe(STOP_POLITECHNIKA.id);
    expect(afterManualStopAttempt.draft.selectedLine).toBe('13');
  });
});

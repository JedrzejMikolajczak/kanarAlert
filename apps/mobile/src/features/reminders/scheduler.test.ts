import type { Journey, Leg, RideLeg } from '@kanaralert/shared';
import { describe, expect, it, vi } from 'vitest';
import { createReminderController } from './scheduler';
import {
  REMINDER_ID_PREFIX,
  type ReminderNotificationsAdapter,
  type ReminderPermissionStatus,
  type ScheduledReminderRequest,
} from './types';

function makeRideLeg(overrides: Partial<RideLeg> = {}): RideLeg {
  const departAt = overrides.departAt ?? '2026-12-16T15:42:00+01:00';
  const scheduledDepartAt = overrides.scheduledDepartAt ?? '2026-12-16T15:42:00+01:00';
  const arriveAt = overrides.arriveAt ?? '2026-12-16T16:02:00+01:00';
  const scheduledArriveAt = overrides.scheduledArriveAt ?? arriveAt;

  return {
    kind: 'ride',
    line: '13',
    mode: 'tram',
    headsign: 'Junikowo',
    color: '#0284C7',
    from: 'Politechnika',
    to: 'Bałtyk',
    departAt,
    arriveAt,
    scheduledDepartAt,
    scheduledArriveAt,
    delayS: 0,
    realtime: true,
    ref: {
      tripId: 'trip-13-1542',
      serviceDate: '2026-12-16',
      fromStopSequence: 1,
      toStopSequence: 6,
    },
    stops: [
      { name: 'Politechnika', at: departAt, scheduledAt: scheduledDepartAt },
      { name: 'Bałtyk', at: arriveAt, scheduledAt: scheduledArriveAt },
    ],
    path: [
      { lat: 52.4036, lon: 16.9494 },
      { lat: 52.4079, lon: 16.9125 },
    ],
    ...overrides,
  };
}

function makeWalkLeg(departAt: string, arriveAt: string): Leg {
  return {
    kind: 'walk',
    from: 'Moja lokalizacja',
    to: 'Politechnika',
    departAt,
    arriveAt,
    distanceM: 220,
    path: [
      { lat: 52.403, lon: 16.951 },
      { lat: 52.4036, lon: 16.9494 },
    ],
  };
}

function makeJourney(legs: Leg[], id = 'journey-1'): Journey {
  const first = legs[0]!;
  const last = legs[legs.length - 1]!;
  return {
    id,
    departAt: first.departAt,
    arriveAt: last.arriveAt,
    durationS: Math.max(
      0,
      Math.round((Date.parse(last.arriveAt) - Date.parse(first.departAt)) / 1000),
    ),
    transfers: Math.max(0, legs.filter((l) => l.kind === 'ride').length - 1),
    walkM: legs.filter((l) => l.kind === 'walk').reduce((sum, l) => sum + l.distanceM, 0),
    legs,
    alerts: [],
  };
}

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
};

function createDeferred(): Deferred {
  let resolveFn!: () => void;
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
}

type ScheduledEntry = {
  readonly request: ScheduledReminderRequest;
  readonly deliverAtMs: number;
};

type FakeAdapterState = {
  permission: ReminderPermissionStatus;
  scheduled: Map<string, ScheduledReminderRequest>;
  scheduledMeta: Map<string, ScheduledEntry>;
  presented: Map<string, ScheduledReminderRequest>;
  history: ScheduledReminderRequest[];
  /** Wszystkie dostarczone powiadomienia: natychmiastowe + zaplanowane po minięciu chwili wyzwolenia. */
  delivered: ScheduledReminderRequest[];
  cancelCalls: string[];
  dismissCalls: string[];
  requestPermissionCalls: number;
  configureCalls: number;
  getNowMs?: () => number;
  onScheduleHook?: (req: ScheduledReminderRequest) => Promise<void>;
  failOn?: {
    ensureConfigured?: boolean;
    getPermissionStatus?: boolean;
    requestPermission?: boolean;
    schedule?: boolean;
    cancelId?: string;
    dismissId?: string;
  };
};

function createFakeAdapter(initial: Partial<FakeAdapterState> = {}): {
  adapter: ReminderNotificationsAdapter;
  state: FakeAdapterState;
  deliverDue: (atMs?: number) => ScheduledReminderRequest[];
  countAudibleDelivered: () => number;
} {
  const state: FakeAdapterState = {
    permission: 'granted',
    scheduled: new Map(),
    scheduledMeta: new Map(),
    presented: new Map(),
    history: [],
    delivered: [],
    cancelCalls: [],
    dismissCalls: [],
    requestPermissionCalls: 0,
    configureCalls: 0,
    ...initial,
  };

  const deliverDue = (explicitNowMs?: number): ScheduledReminderRequest[] => {
    const currentNowMs = explicitNowMs ?? state.getNowMs?.();
    if (currentNowMs === undefined) {
      return [];
    }
    const dueEntries = Array.from(state.scheduledMeta.values())
      .filter((entry) => entry.deliverAtMs <= currentNowMs)
      .sort((a, b) => a.deliverAtMs - b.deliverAtMs);

    const newlyDelivered: ScheduledReminderRequest[] = [];
    for (const entry of dueEntries) {
      state.scheduledMeta.delete(entry.request.identifier);
      state.scheduled.delete(entry.request.identifier);
      state.presented.set(entry.request.identifier, entry.request);
      state.delivered.push(entry.request);
      newlyDelivered.push(entry.request);
    }
    return newlyDelivered;
  };

  const countAudibleDelivered = (): number => {
    deliverDue();
    return state.delivered.filter((req) => !req.silent).length;
  };

  const adapter: ReminderNotificationsAdapter = {
    ensureConfigured: async () => {
      deliverDue();
      state.configureCalls += 1;
      if (state.failOn?.ensureConfigured) {
        throw new Error('configure failed');
      }
    },
    getPermissionStatus: async () => {
      deliverDue();
      if (state.failOn?.getPermissionStatus) {
        throw new Error('permission check failed');
      }
      return state.permission;
    },
    requestPermission: async () => {
      deliverDue();
      state.requestPermissionCalls += 1;
      if (state.failOn?.requestPermission) {
        throw new Error('permission request failed');
      }
      return state.permission;
    },
    schedule: async (req) => {
      deliverDue();
      if (state.onScheduleHook) {
        await state.onScheduleHook(req);
      }
      if (state.failOn?.schedule) {
        throw new Error('schedule failed');
      }
      state.history.push(req);
      if (req.delaySeconds <= 0) {
        state.presented.set(req.identifier, req);
        state.delivered.push(req);
      } else {
        state.scheduled.set(req.identifier, req);
        const nowMs = state.getNowMs?.();
        if (nowMs !== undefined) {
          state.scheduledMeta.set(req.identifier, {
            request: req,
            deliverAtMs: nowMs + req.delaySeconds * 1_000,
          });
        }
      }
      return req.identifier;
    },
    cancelScheduled: async (id) => {
      deliverDue();
      state.cancelCalls.push(id);
      if (state.failOn?.cancelId === id) {
        throw new Error(`cancel failed for ${id}`);
      }
      state.scheduled.delete(id);
      state.scheduledMeta.delete(id);
    },
    getAllScheduledIdentifiers: async () => {
      deliverDue();
      return Array.from(state.scheduled.keys());
    },
    dismissPresented: async (id) => {
      deliverDue();
      state.dismissCalls.push(id);
      if (state.failOn?.dismissId === id) {
        throw new Error(`dismiss failed for ${id}`);
      }
      state.presented.delete(id);
    },
    getPresentedIdentifiers: async () => {
      deliverDue();
      return Array.from(state.presented.keys());
    },
  };

  return { adapter, state, deliverDue, countAudibleDelivered };
}

describe('reminders/scheduler — synchronizacja, zegar demo, opóźnienia i odporność', () => {
  it('działa z zegarem demo: planuje po względnych sekundach czasu rzeczywistego, nie dacie z 2026', async () => {
    const { adapter, state } = createFakeAdapter();
    const demoNowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => demoNowMs });

    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    const result = await controller.sync({
      sessionId: 1,
      journey,
      demoMode: true,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('scheduled');
    expect(result.immediateKind).toBe('start');

    // Natychmiastowe powiadomienie trafiło jako widoczne (ciche)
    expect(state.presented.size).toBe(1);
    const immediate = state.presented.get(`${REMINDER_ID_PREFIX}immediate`);
    expect(immediate?.delaySeconds).toBe(0);
    expect(immediate?.silent).toBe(true);
    expect(immediate?.body).toContain('dane demo z 15:30');

    // Przyszłe przypomnienia mają dodatnie względne sekundy: 120 s (15:32), 420 s (15:37), 600 s (15:40)
    expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_leave`)?.delaySeconds).toBe(120);
    expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.delaySeconds).toBe(420);
    expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_departure`)?.delaySeconds).toBe(600);
  });

  it('ignoruje zmiany poniżej 1 min, a przy opóźnieniu i nadrobieniu podmienia sloty bez duplikatów i wysyła po 1 powiadomieniu', async () => {
    const { adapter, state } = createFakeAdapter();
    let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });

    const baseJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:42:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 0,
      }),
    ]);

    await controller.sync({ sessionId: 1, journey: baseJourney });
    const historyCountAfterStart = state.history.length;
    expect(historyCountAfterStart).toBe(4);

    // 1. Zmiana o +25 s (< 1 min, ta sama wyświetlana godzina 15:42) -> brak podmiany i brak nowego powiadomienia
    nowMs = Date.parse('2026-12-16T15:30:30+01:00');
    const tinyJitter = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:42:25+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 25,
      }),
    ]);
    const jitterRes = await controller.sync({ sessionId: 1, journey: tinyJitter });
    expect(jitterRes.status).toBe('unchanged');
    expect(state.history.length).toBe(historyCountAfterStart);

    // 2. Opóźnienie rośnie do +4 min (15:42 -> 15:46, wyjście 15:41) -> podmiana bez duplikatów + 1 alert
    nowMs = Date.parse('2026-12-16T15:31:00+01:00');
    const delayedJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:46:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 240,
      }),
    ]);
    const delayRes = await controller.sync({ sessionId: 1, journey: delayedJourney });
    expect(delayRes.status).toBe('updated');
    expect(delayRes.immediateKind).toBe('time_change');
    expect(state.scheduled.size).toBe(3); // dokładnie 3 przyszłe sloty, zero duplikatów
    expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_leave`)?.delaySeconds).toBe(300); // 15:36 - 15:31
    expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.delaySeconds).toBe(600); // 15:41 - 15:31
    expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_departure`)?.delaySeconds).toBe(780); // 15:44 - 15:31
    expect(state.presented.size).toBe(1);
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toContain('Opóźnienie');
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toContain('15:46');
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.body).toContain('+4 min');

    // Ponowne odświeżenie z tym samym +4 min (kolejny cykl pollingu) -> ZERO nowych powiadomień
    nowMs = Date.parse('2026-12-16T15:31:15+01:00');
    const historyAfterDelay = state.history.length;
    const pollAgain = await controller.sync({ sessionId: 1, journey: delayedJourney });
    expect(pollAgain.status).toBe('unchanged');
    expect(state.history.length).toBe(historyAfterDelay);

    // 3. Pojazd nadrabia opóźnienie: 15:46 -> 15:41 (-1 min względem rozkładu), a jest już 15:37!
    // Nowa chwila wyjścia to 15:36 (już minęła) -> kasuje before_leave i leave_now, daje 1 alert „Wyjdź teraz”
    nowMs = Date.parse('2026-12-16T15:37:00+01:00');
    const caughtUpJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:41:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: -60,
      }),
    ]);
    const catchUpRes = await controller.sync({ sessionId: 1, journey: caughtUpJourney });
    expect(catchUpRes.status).toBe('updated');
    expect(catchUpRes.immediateKind).toBe('time_change');
    expect(state.scheduled.size).toBe(1);
    expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_departure`)).toBe(true);
    expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_departure`)?.delaySeconds).toBe(120); // 15:39 - 15:37
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toBe(
      'Wyjdź teraz · 13 o 15:41, Politechnika',
    );
  });

  it('przy zmianie tylko zewnętrznego dojścia podmienia wyłącznie sloty zależne od wyjścia, nie ruszając before_departure', async () => {
    const { adapter, state } = createFakeAdapter();
    const nowMs = Date.parse('2026-12-16T15:25:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });

    const journey = makeJourney([makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' })]);

    await controller.sync({ sessionId: 1, journey, externalWalkDurationS: 180 });
    state.cancelCalls.length = 0;

    // Użytkownik odszedł dalej od przystanku: dojście 3 min -> 5 min (leaveAt 15:37 -> 15:35, odjazd bez zmian 15:42)
    const res = await controller.sync({ sessionId: 1, journey, externalWalkDurationS: 300 });
    expect(res.status).toBe('updated');
    expect(res.canceledIdentifiers).toContain(`${REMINDER_ID_PREFIX}before_leave`);
    expect(res.canceledIdentifiers).toContain(`${REMINDER_ID_PREFIX}leave_now`);
    expect(res.canceledIdentifiers).not.toContain(`${REMINDER_ID_PREFIX}before_departure`);
  });

  it('dla odwołanego kursu kasuje przyszłe przypomnienia i wysyła dokładnie jedno powiadomienie mimo kolejnych odświeżeń', async () => {
    const { adapter, state } = createFakeAdapter();
    let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });

    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    await controller.sync({ sessionId: 1, journey });
    expect(state.scheduled.size).toBe(3);

    nowMs = Date.parse('2026-12-16T15:31:00+01:00');
    const firstCancel = await controller.sync({
      sessionId: 1,
      journey,
      firstRideCanceled: true,
    });
    expect(firstCancel.status).toBe('updated');
    expect(firstCancel.immediateKind).toBe('canceled');
    expect(state.scheduled.size).toBe(0);
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toBe(
      'Kurs 13 odwołany (15:42)',
    );

    const historyAfterCancel = state.history.length;

    // Kolejne odświeżenia z nadal odwołanym kursem nie wysyłają serii powiadomień
    nowMs = Date.parse('2026-12-16T15:31:15+01:00');
    const secondCancel = await controller.sync({
      sessionId: 1,
      journey,
      firstRideCanceled: true,
    });
    expect(secondCancel.status).toBe('unchanged');
    expect(state.history.length).toBe(historyAfterCancel);
  });

  it('jest odporny na szybkie równoległe wywołania w locie: start(A) -> koniec -> start(B) zostawia wyłącznie podróż B', async () => {
    const enteredFirstSchedule = createDeferred();
    const releaseFirstSchedule = createDeferred();
    let firstScheduleBlocked = false;

    const { adapter, state } = createFakeAdapter({
      onScheduleHook: async () => {
        if (!firstScheduleBlocked) {
          firstScheduleBlocked = true;
          enteredFirstSchedule.resolve();
          await releaseFirstSchedule.promise;
        }
      },
    });

    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });

    const journeyA = makeJourney(
      [
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({ line: '13', from: 'Politechnika', departAt: '2026-12-16T15:42:00+01:00' }),
      ],
      'journey-A',
    );
    const journeyB = makeJourney(
      [
        makeWalkLeg('2026-12-16T15:45:00+01:00', '2026-12-16T15:48:00+01:00'),
        makeRideLeg({ line: '16', from: 'Rondo Kaponiera', departAt: '2026-12-16T15:48:00+01:00' }),
      ],
      'journey-B',
    );

    // Uruchamiamy start(A) i czekamy aż wejdzie w środek adapter.schedule()
    const pStartA = controller.sync({ sessionId: 1, journey: journeyA });
    await enteredFirstSchedule.promise;

    // W locie wywołujemy clear() oraz start(B)
    const pClear = controller.clear();
    const pStartB = controller.sync({ sessionId: 2, journey: journeyB });

    // Odblokowujemy zablokowane wywołanie z start(A)
    releaseFirstSchedule.resolve();

    const [resA, resClear, resB] = await Promise.all([pStartA, pClear, pStartB]);
    expect(resA.status).toBe('superseded');
    expect(resClear.ok).toBe(true);
    expect(resB.status).toBe('scheduled');

    // W systemie zostały WYŁĄCZNIE powiadomienia podróży B (linia 16, Rondo Kaponiera)
    expect(state.presented.size).toBe(1);
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toContain('16');
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toContain(
      'Rondo Kaponiera',
    );
    expect(state.scheduled.size).toBe(3);
    for (const req of state.scheduled.values()) {
      const combined = `${req.title} ${req.body}`;
      expect(combined).toContain('16');
      expect(combined).toContain('Rondo Kaponiera');
      expect(combined).not.toContain('Politechnika');
    }
  });

  it('jest odporny na synchroniczną serię start(A) -> koniec -> start(B) bez oczekiwania między wywołaniami', async () => {
    const { adapter, state } = createFakeAdapter();
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });

    const journeyA = makeJourney(
      [makeRideLeg({ line: '13', from: 'Politechnika', departAt: '2026-12-16T15:42:00+01:00' })],
      'journey-A',
    );
    const journeyB = makeJourney(
      [makeRideLeg({ line: '16', from: 'Rondo Kaponiera', departAt: '2026-12-16T15:48:00+01:00' })],
      'journey-B',
    );

    const [resA, resClear, resB] = await Promise.all([
      controller.sync({ sessionId: 1, journey: journeyA }),
      controller.clear(),
      controller.sync({ sessionId: 2, journey: journeyB }),
    ]);

    expect(resA.status).toBe('superseded');
    expect(resClear.ok).toBe(true);
    expect(resB.status).toBe('scheduled');
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toContain('16');
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).not.toContain('13');
  });

  it('szybkie start -> koniec w trakcie planowania zostawia pusty system powiadomień', async () => {
    const enteredSchedule = createDeferred();
    const releaseSchedule = createDeferred();
    let blockedOnce = false;

    const { adapter, state } = createFakeAdapter({
      onScheduleHook: async () => {
        if (!blockedOnce) {
          blockedOnce = true;
          enteredSchedule.resolve();
          await releaseSchedule.promise;
        }
      },
    });

    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });
    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    const pStart = controller.sync({ sessionId: 1, journey });
    await enteredSchedule.promise;
    const pClear = controller.clear();

    releaseSchedule.resolve();
    const [startRes, clearRes] = await Promise.all([pStart, pClear]);

    expect(startRes.status).toBe('superseded');
    expect(clearRes.ok).toBe(true);
    expect(state.scheduled.size).toBe(0);
    expect(state.presented.size).toBe(0);
  });

  it('rozpoczęcie innej podróży (nowy sessionId) bez osobnego clear() kasuje stare przypomnienia', async () => {
    const { adapter, state } = createFakeAdapter();
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });

    const journeyA = makeJourney(
      [
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({ line: '13', from: 'Politechnika', departAt: '2026-12-16T15:42:00+01:00' }),
      ],
      'journey-A',
    );
    const journeyB = makeJourney(
      [makeRideLeg({ line: '5', from: 'Most Teatralny', departAt: '2026-12-16T15:41:00+01:00' })],
      'journey-B',
    );

    await controller.sync({ sessionId: 1, journey: journeyA });
    expect(state.scheduled.size).toBe(3);

    const resB = await controller.sync({ sessionId: 2, journey: journeyB });
    expect(resB.status).toBe('scheduled');
    // journeyB ma brak dojścia, więc before_departure jest scalone z leave_now -> 2 przyszłe sloty (stary before_departure został skasowany!)
    expect(state.scheduled.size).toBe(2);
    expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_departure`)).toBe(false);
    expect(state.presented.get(`${REMINDER_ID_PREFIX}immediate`)?.title).toContain(
      'Most Teatralny',
    );
  });

  it('kasuje zaplanowane i widoczne przypomnienia po restarcie aplikacji, nie ruszając cudzych powiadomień', async () => {
    const { adapter, state } = createFakeAdapter();

    // Symulujemy stan w systemie po ubiciu aplikacji: nasze osierocone powiadomienia + cudze powiadomienia
    state.scheduled.set(`${REMINDER_ID_PREFIX}leave_now`, {
      identifier: `${REMINDER_ID_PREFIX}leave_now`,
      title: 'Stare',
      body: 'Stare',
      delaySeconds: 120,
      silent: false,
    });
    state.scheduled.set('foreign-plugin:notif-1', {
      identifier: 'foreign-plugin:notif-1',
      title: 'Cudze',
      body: 'Cudze',
      delaySeconds: 300,
      silent: false,
    });
    state.presented.set(`${REMINDER_ID_PREFIX}immediate`, {
      identifier: `${REMINDER_ID_PREFIX}immediate`,
      title: 'Stare widoczne',
      body: 'Stare widoczne',
      delaySeconds: 0,
      silent: true,
    });
    state.presented.set('foreign-plugin:notif-2', {
      identifier: 'foreign-plugin:notif-2',
      title: 'Cudze widoczne',
      body: 'Cudze widoczne',
      delaySeconds: 0,
      silent: false,
    });

    // Świeży kontroler (pusty stan w RAM — jak po ponownym otwarciu aplikacji)
    const freshController = createReminderController({
      adapter,
      getNowMs: () => Date.parse('2026-12-16T15:35:00+01:00'),
    });

    const cleared = await freshController.clear();
    expect(cleared).toEqual({ ok: true, canceledCount: 1, dismissedCount: 1 });
    expect(Array.from(state.scheduled.keys())).toEqual(['foreign-plugin:notif-1']);
    expect(Array.from(state.presented.keys())).toEqual(['foreign-plugin:notif-2']);
  });

  it('nie pyta sam o zgodę przy sync(), a przy odmowie lub braku zgody nie psuje aplikacji', async () => {
    const { adapter, state } = createFakeAdapter({ permission: 'undetermined' });
    const controller = createReminderController({
      adapter,
      getNowMs: () => Date.parse('2026-12-16T15:30:00+01:00'),
    });

    const journey = makeJourney([makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' })]);

    const res1 = await controller.sync({ sessionId: 1, journey });
    expect(res1.ok).toBe(false);
    expect(res1.status).toBe('permission_denied');
    expect(res1.permission).toBe('undetermined');
    expect(state.requestPermissionCalls).toBe(0);
    expect(state.scheduled.size).toBe(0);
    expect(state.presented.size).toBe(0);

    // Dopiero jawne wywołanie requestPermission() pyta system o zgodę
    state.permission = 'denied';
    const asked = await controller.requestPermission();
    expect(asked).toBe('denied');
    expect(state.requestPermissionCalls).toBe(1);

    const res2 = await controller.sync({ sessionId: 1, journey });
    expect(res2.status).toBe('permission_denied');
    expect(res2.permission).toBe('denied');
    expect(state.requestPermissionCalls).toBe(1);
  });

  it('błąd systemu powiadomień nie rzuca nieobsłużonego wyjątku i nie loguje nazw linii ani przystanków', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const { adapter, state } = createFakeAdapter({
        failOn: { schedule: true },
      });
      const controller = createReminderController({
        adapter,
        getNowMs: () => Date.parse('2026-12-16T15:30:00+01:00'),
      });
      const journey = makeJourney([
        makeRideLeg({ line: '13', from: 'Politechnika', departAt: '2026-12-16T15:42:00+01:00' }),
      ]);

      const syncRes = await controller.sync({ sessionId: 1, journey });
      expect(syncRes.ok).toBe(false);
      expect(syncRes.status).toBe('error');

      state.failOn = { getPermissionStatus: true, requestPermission: true };
      expect(await controller.getPermissionStatus()).toBe('denied');
      expect(await controller.requestPermission()).toBe('denied');

      // Błąd kasowania jednego wpisu nie zatrzymuje kasowania pozostałych
      state.failOn = { cancelId: `${REMINDER_ID_PREFIX}before_leave` };
      state.scheduled.set(`${REMINDER_ID_PREFIX}before_leave`, {
        identifier: `${REMINDER_ID_PREFIX}before_leave`,
        title: 'A',
        body: 'A',
        delaySeconds: 60,
        silent: false,
      });
      state.scheduled.set(`${REMINDER_ID_PREFIX}leave_now`, {
        identifier: `${REMINDER_ID_PREFIX}leave_now`,
        title: 'B',
        body: 'B',
        delaySeconds: 120,
        silent: false,
      });

      const clearRes = await controller.clear();
      expect(clearRes.ok).toBe(false);
      expect(clearRes.canceledCount).toBe(1);
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}leave_now`)).toBe(false);

      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('odświeżenie <= 90 s przed „Wyjdź teraz” (utrata RT lub drobny delayS bez zmiany godziny) nie kasuje przypomnienia', async () => {
    const baseJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:42:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 0,
        realtime: true,
      }),
    ]);

    // Wariant A: utrata danych na żywo (realtime: false, delayS: null) o 15:36:00 (60 s przed 15:37)
    {
      const { adapter, state } = createFakeAdapter();
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: baseJourney });
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}leave_now`)).toBe(true);

      nowMs = Date.parse('2026-12-16T15:36:00+01:00');
      const noRtJourney = makeJourney([
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({
          departAt: '2026-12-16T15:42:00+01:00',
          scheduledDepartAt: '2026-12-16T15:42:00+01:00',
          delayS: null,
          realtime: false,
        }),
      ]);

      const res = await controller.sync({ sessionId: 1, journey: noRtJourney });
      expect(res.status).toBe('updated');
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}leave_now`)).toBe(true);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.delaySeconds).toBe(60);
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_departure`)).toBe(true);
    }

    // Wariant B: tylko delayS: 40 (ta sama wyświetlana godzina 15:42) o 15:36:00
    {
      const { adapter, state } = createFakeAdapter();
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: baseJourney });

      nowMs = Date.parse('2026-12-16T15:36:00+01:00');
      const minorDelayJourney = makeJourney([
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({
          departAt: '2026-12-16T15:42:00+01:00',
          scheduledDepartAt: '2026-12-16T15:42:00+01:00',
          delayS: 40,
          realtime: true,
        }),
      ]);

      const res = await controller.sync({ sessionId: 1, journey: minorDelayJourney });
      expect(res.status).toBe('updated');
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}leave_now`)).toBe(true);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.delaySeconds).toBe(60);
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_departure`)).toBe(true);
    }

    // Wariant C: zmiana godziny zanim leave_now zadzwoniło, po której leave_now wypada <= 90 s od „teraz”
    // (15:36:45 -> nowy odjazd 15:43, wyjście 15:38 za 75 s)
    {
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const { adapter, state } = createFakeAdapter({ getNowMs: () => nowMs });
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: baseJourney });

      nowMs = Date.parse('2026-12-16T15:36:45+01:00');
      const shiftedJourney = makeJourney([
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({
          departAt: '2026-12-16T15:43:00+01:00',
          scheduledDepartAt: '2026-12-16T15:42:00+01:00',
          delayS: 60,
          realtime: true,
        }),
      ]);

      const res = await controller.sync({ sessionId: 1, journey: shiftedJourney });
      expect(res.status).toBe('updated');
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}leave_now`)).toBe(true);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.delaySeconds).toBe(75);
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_departure`)).toBe(true);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_departure`)?.delaySeconds).toBe(255);
    }
  });

  it('wahanie opóźnienia (15:46 <-> 15:45 co 30 s) i rosnące opóźnienie (3->4->5->6 min) dają 1 alert z dźwiękiem i cicho aktualizują sloty', async () => {
    const makeDelayed = (departHHMM: string, delayS: number) =>
      makeJourney([
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({
          departAt: `2026-12-16T${departHHMM}:00+01:00`,
          scheduledDepartAt: '2026-12-16T15:42:00+01:00',
          delayS,
          realtime: true,
        }),
      ]);

    // 1. Wahanie 6 razy co 30 s od 15:21: 15:46 <-> 15:45
    {
      const { adapter, state } = createFakeAdapter();
      let nowMs = Date.parse('2026-12-16T15:20:00+01:00');
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: makeDelayed('15:42', 0) });

      const oscillations: Array<[string, string, number]> = [
        ['15:21:00', '15:46', 240],
        ['15:21:30', '15:45', 180],
        ['15:22:00', '15:46', 240],
        ['15:22:30', '15:45', 180],
        ['15:23:00', '15:46', 240],
        ['15:23:30', '15:45', 180],
      ];

      let alertCount = 0;
      for (const [nowTime, depHHMM, delayS] of oscillations) {
        nowMs = Date.parse(`2026-12-16T${nowTime}+01:00`);
        const res = await controller.sync({ sessionId: 1, journey: makeDelayed(depHHMM, delayS) });
        expect(res.status).toBe('updated');
        if (res.immediateKind === 'time_change') {
          alertCount += 1;
        }
      }

      // Dokładnie 1 alert z dźwiękiem mimo 6 wahań!
      expect(alertCount).toBe(1);
      const audibleImmediates = state.history.filter(
        (r) => r.delaySeconds === 0 && r.silent === false,
      );
      expect(audibleImmediates).toHaveLength(1);
      // A zaplanowane przypomnienia mają aktualną godzinę z ostatniego kroku (15:45 -> wyjście 15:40, przed odjazdem 15:43)
      expect(state.scheduled.size).toBe(3);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.title).toBe(
        'Wyjdź teraz (15:40)',
      );
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_departure`)?.title).toBe(
        'Linia 13 za 2 min (15:45)',
      );
    }

    // 2. Rosnące opóźnienie krok po kroku: +3, +4, +5, +6 min -> nadal tylko 1 alert z dźwiękiem
    {
      const { adapter, state } = createFakeAdapter();
      let nowMs = Date.parse('2026-12-16T15:20:00+01:00');
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: makeDelayed('15:42', 0) });

      const steps: Array<[string, string, number]> = [
        ['15:21:00', '15:45', 180],
        ['15:22:00', '15:46', 240],
        ['15:23:00', '15:47', 300],
        ['15:24:00', '15:48', 360],
      ];

      let alertCount = 0;
      for (const [nowTime, depHHMM, delayS] of steps) {
        nowMs = Date.parse(`2026-12-16T${nowTime}+01:00`);
        const res = await controller.sync({ sessionId: 1, journey: makeDelayed(depHHMM, delayS) });
        expect(res.status).toBe('updated');
        if (res.immediateKind === 'time_change') {
          alertCount += 1;
        }
      }

      expect(alertCount).toBe(1);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.title).toBe(
        'Wyjdź teraz (15:43)',
      );

      // Wyjątek 1: duża zmiana po upływie odstępu czasu (>= 5 min później i >= 5 min od ostatniego alertu 15:45) -> 1 nowy alert
      nowMs = Date.parse('2026-12-16T15:27:00+01:00');
      const bigJump = await controller.sync({ sessionId: 1, journey: makeDelayed('15:51', 540) });
      expect(bigJump.immediateKind).toBe('time_change');

      // Wyjątek 2: odwołanie kursu od razu po alercie -> alarmuje natychmiast
      nowMs = Date.parse('2026-12-16T15:27:30+01:00');
      const canceledRes = await controller.sync({
        sessionId: 1,
        journey: makeDelayed('15:51', 540),
        firstRideCanceled: true,
      });
      expect(canceledRes.immediateKind).toBe('canceled');
    }
  });

  it('nakładające się sync tej samej sesji oraz ponowienie po błędzie adaptera nie gubią alertu o opóźnieniu', async () => {
    const baseJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:42:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 0,
      }),
    ]);
    const delayed4 = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:46:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 240,
      }),
    ]);
    const delayed5 = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:47:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 300,
      }),
    ]);

    // 1. Nakładające się sync (onScheduleHook zatrzymuje pierwsze w trakcie planowania przyszłego slotu)
    {
      const enteredUpdateSchedule = createDeferred();
      const releaseUpdateSchedule = createDeferred();
      let blockNextSchedule = false;

      const { adapter, state } = createFakeAdapter({
        onScheduleHook: async () => {
          if (blockNextSchedule) {
            blockNextSchedule = false;
            enteredUpdateSchedule.resolve();
            await releaseUpdateSchedule.promise;
          }
        },
      });

      let nowMs = Date.parse('2026-12-16T15:25:00+01:00');
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: baseJourney });

      // Pierwsze odświeżenie z opóźnieniem blokuje się w trakcie planowania slotu
      nowMs = Date.parse('2026-12-16T15:26:00+01:00');
      blockNextSchedule = true;
      const pFirstUpdate = controller.sync({ sessionId: 1, journey: delayed4 });
      await enteredUpdateSchedule.promise;

      // W tym czasie przychodzi drugie odświeżenie tej samej sesji (15:47)
      const pSecondUpdate = controller.sync({ sessionId: 1, journey: delayed5 });
      releaseUpdateSchedule.resolve();

      const [firstRes, secondRes] = await Promise.all([pFirstUpdate, pSecondUpdate]);
      expect(firstRes.status).toBe('superseded');
      expect(secondRes.status).toBe('updated');
      // Drugie sync nadal porównuje się z poprzednim stanem sesji 1 (15:42) i wysyła alert o opóźnieniu, nie ciche `start`!
      expect(secondRes.immediateKind).toBe('time_change');
      const immediate = state.presented.get(`${REMINDER_ID_PREFIX}immediate`);
      expect(immediate?.silent).toBe(false);
      expect(immediate?.title).toContain('Opóźnienie');
      expect(immediate?.title).toContain('15:47');
      expect(state.scheduled.size).toBe(3);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}leave_now`)?.title).toBe(
        'Wyjdź teraz (15:42)',
      );
    }

    // 2. Błąd adaptera przy pierwszym odświeżeniu, potem udane ponowienie dla tej samej sesji -> alert nie ginie
    {
      const { adapter, state } = createFakeAdapter();
      let nowMs = Date.parse('2026-12-16T15:25:00+01:00');
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: baseJourney });

      nowMs = Date.parse('2026-12-16T15:26:00+01:00');
      state.failOn = { schedule: true };
      const failedRes = await controller.sync({ sessionId: 1, journey: delayed4 });
      expect(failedRes.status).toBe('error');

      state.failOn = undefined;
      const retryRes = await controller.sync({ sessionId: 1, journey: delayed4 });
      expect(retryRes.status).toBe('updated');
      expect(retryRes.immediateKind).toBe('time_change');
      const immediate = state.presented.get(`${REMINDER_ID_PREFIX}immediate`);
      expect(immediate?.silent).toBe(false);
      expect(immediate?.title).toContain('Opóźnienie');
      expect(immediate?.title).toContain('15:46');
      expect(state.scheduled.size).toBe(3);
    }
  });

  it('po minięciu zaplanowanego „Wyjdź teraz” utrata RT lub delayS: 40 (ta sama godzina) nie wysyła fałszywego alertu „Zmiana godziny”', async () => {
    const baseJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:42:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 0,
        realtime: true,
      }),
    ]);

    // Wariant A: sync o 15:38 z realtime: false, delayS: null (15:42 bez zmian)
    {
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const { adapter, state, deliverDue, countAudibleDelivered } = createFakeAdapter({
        getNowMs: () => nowMs,
      });
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: baseJourney });

      // Zegar mija 15:32 (before_leave) i 15:37 (leave_now) — oba zaplanowane powiadomienia zostały dostarczone
      nowMs = Date.parse('2026-12-16T15:38:00+01:00');
      deliverDue(nowMs);
      expect(countAudibleDelivered()).toBe(2);

      const noRtJourney = makeJourney([
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({
          departAt: '2026-12-16T15:42:00+01:00',
          scheduledDepartAt: '2026-12-16T15:42:00+01:00',
          delayS: null,
          realtime: false,
        }),
      ]);

      const res = await controller.sync({ sessionId: 1, journey: noRtJourney });
      expect(res.status).toBe('updated');
      expect(res.immediateKind).toBeNull();
      // Nadal wyłącznie 2 dźwięki (15:32 + 15:37), żadnego drugiego „Wyjdź teraz / Zmiana godziny”
      expect(countAudibleDelivered()).toBe(2);
      expect(state.delivered.some((n) => n.body.includes('Zmiana godziny'))).toBe(false);
      // Zostało tylko oczekujące before_departure (15:40)
      expect(Array.from(state.scheduled.keys())).toEqual([`${REMINDER_ID_PREFIX}before_departure`]);
    }

    // Wariant B: sync o 15:38 z delayS: 40 (ta sama wyświetlana godzina 15:42)
    {
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const { adapter, state, deliverDue, countAudibleDelivered } = createFakeAdapter({
        getNowMs: () => nowMs,
      });
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: baseJourney });

      nowMs = Date.parse('2026-12-16T15:38:00+01:00');
      deliverDue(nowMs);
      expect(countAudibleDelivered()).toBe(2);

      const minorDelayJourney = makeJourney([
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({
          departAt: '2026-12-16T15:42:00+01:00',
          scheduledDepartAt: '2026-12-16T15:42:00+01:00',
          delayS: 40,
          realtime: true,
        }),
      ]);

      const res = await controller.sync({ sessionId: 1, journey: minorDelayJourney });
      expect(res.status).toBe('updated');
      expect(res.immediateKind).toBeNull();
      expect(countAudibleDelivered()).toBe(2);
      expect(state.delivered.some((n) => n.body.includes('Zmiana godziny'))).toBe(false);
      expect(Array.from(state.scheduled.keys())).toEqual([`${REMINDER_ID_PREFIX}before_departure`]);
    }
  });

  it('przypomnienie, które już zadzwoniło, nie jest planowane drugi raz przy drobnym przesunięciu (+1 min), ale wraca przy dużym (>= 5 min)', async () => {
    const makeWithDelay = (departHHMM: string, delayS: number) =>
      makeJourney([
        makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
        makeRideLeg({
          departAt: `2026-12-16T${departHHMM}:00+01:00`,
          scheduledDepartAt: '2026-12-16T15:42:00+01:00',
          delayS,
          realtime: true,
        }),
      ]);

    // 1. before_leave zadzwoniło o 15:32; sync o 15:32:10 z 15:43 (+1 min) NIE planuje drugiego before_leave na 15:33
    {
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const { adapter, state, deliverDue, countAudibleDelivered } = createFakeAdapter({
        getNowMs: () => nowMs,
      });
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: makeWithDelay('15:42', 0) });

      nowMs = Date.parse('2026-12-16T15:32:10+01:00');
      deliverDue(nowMs);
      expect(countAudibleDelivered()).toBe(1); // before_leave o 15:32

      const res = await controller.sync({ sessionId: 1, journey: makeWithDelay('15:43', 60) });
      expect(res.status).toBe('updated');
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_leave`)).toBe(false);
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}leave_now`)).toBe(true);
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_departure`)).toBe(true);

      // O 15:34 nie przychodzi żadne drugie „Wyjdź za 5 min”
      nowMs = Date.parse('2026-12-16T15:34:00+01:00');
      deliverDue(nowMs);
      const beforeLeaveCount = state.delivered.filter((n) =>
        n.title.startsWith('Wyjdź za 5 min'),
      ).length;
      expect(beforeLeaveCount).toBe(1);
      // Łącznie 2 dźwięki: 15:32 before_leave + 15:32:10 alert o opóźnieniu
      expect(countAudibleDelivered()).toBe(2);
    }

    // 2. leave_now zadzwoniło o 15:37; wahanie 15:43 (15:37:10) -> 15:42 (15:38:10) daje najwyżej 1 alert o opóźnieniu (zero powtórnych „Wyjdź teraz”)
    {
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const { adapter, state, deliverDue, countAudibleDelivered } = createFakeAdapter({
        getNowMs: () => nowMs,
      });
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: makeWithDelay('15:42', 0) });

      // Dostarczone: 15:32 before_leave + 15:37 leave_now (2 dźwięki)
      nowMs = Date.parse('2026-12-16T15:37:10+01:00');
      deliverDue(nowMs);
      expect(countAudibleDelivered()).toBe(2);

      const delayRes = await controller.sync({ sessionId: 1, journey: makeWithDelay('15:43', 60) });
      expect(delayRes.immediateKind).toBe('time_change');
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}leave_now`)).toBe(false);

      // Mija 15:38:00 — żadne drugie „Wyjdź teraz (15:38)” nie dzwoni
      nowMs = Date.parse('2026-12-16T15:38:10+01:00');
      deliverDue(nowMs);
      const backRes = await controller.sync({ sessionId: 1, journey: makeWithDelay('15:42', 0) });
      expect(backRes.immediateKind).toBeNull();

      // Łącznie 3 dźwięki od 15:30 (15:32 before_leave + 15:37 leave_now + 15:37:10 opóźnienie),
      // czyli tylko 2 dźwięki po 15:37 (zamiast 4), i dokładnie jedno „Wyjdź teraz”
      expect(countAudibleDelivered()).toBe(3);
      const leaveNowDelivered = state.delivered.filter((n) => n.title.startsWith('Wyjdź teraz'));
      expect(leaveNowDelivered).toHaveLength(1);
    }

    // 3. Duże przesunięcie (>= 5 min): before_leave zadzwoniło o 15:32, o 15:32:10 opóźnienie +10 min -> before_leave wraca na 15:42
    {
      let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
      const { adapter, state, deliverDue } = createFakeAdapter({ getNowMs: () => nowMs });
      const controller = createReminderController({ adapter, getNowMs: () => nowMs });

      await controller.sync({ sessionId: 1, journey: makeWithDelay('15:42', 0) });

      nowMs = Date.parse('2026-12-16T15:32:10+01:00');
      deliverDue(nowMs);

      await controller.sync({ sessionId: 1, journey: makeWithDelay('15:52', 600) });
      expect(state.scheduled.has(`${REMINDER_ID_PREFIX}before_leave`)).toBe(true);
      expect(state.scheduled.get(`${REMINDER_ID_PREFIX}before_leave`)?.title).toBe(
        'Wyjdź za 5 min (15:47)',
      );
    }
  });

  it('wahanie „odwołany / nieodwołany” nie daje serii alertów i po cichu podmienia zaplanowane sloty', async () => {
    let nowMs = Date.parse('2026-12-16T15:20:00+01:00');
    const { adapter, state, countAudibleDelivered } = createFakeAdapter({
      getNowMs: () => nowMs,
    });
    const controller = createReminderController({ adapter, getNowMs: () => nowMs });

    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    await controller.sync({ sessionId: 1, journey });
    expect(countAudibleDelivered()).toBe(0); // start jest cichy
    expect(state.scheduled.size).toBe(3);

    // 15:21: odwołany -> 1. alert („Kurs 13 odwołany”), sloty skasowane
    nowMs = Date.parse('2026-12-16T15:21:00+01:00');
    const cancel1 = await controller.sync({ sessionId: 1, journey, firstRideCanceled: true });
    expect(cancel1.immediateKind).toBe('canceled');
    expect(state.scheduled.size).toBe(0);
    expect(countAudibleDelivered()).toBe(1);

    // 15:21:30: przywrócony -> najwyżej 1 alert o przywróceniu, sloty przywrócone
    nowMs = Date.parse('2026-12-16T15:21:30+01:00');
    const restore1 = await controller.sync({ sessionId: 1, journey, firstRideCanceled: false });
    expect(restore1.immediateKind).toBe('time_change');
    expect(state.scheduled.size).toBe(3);
    expect(countAudibleDelivered()).toBe(2);

    // 15:22:00: ponownie odwołany w ramach odstępu -> BEZ kolejnego alertu, sloty skasowane po cichu
    nowMs = Date.parse('2026-12-16T15:22:00+01:00');
    const cancel2 = await controller.sync({ sessionId: 1, journey, firstRideCanceled: true });
    expect(cancel2.immediateKind).toBeNull();
    expect(state.scheduled.size).toBe(0);
    expect(countAudibleDelivered()).toBe(2);

    // 15:22:30: ponownie przywrócony -> BEZ kolejnego alertu, sloty przywrócone po cichu
    nowMs = Date.parse('2026-12-16T15:22:30+01:00');
    const restore2 = await controller.sync({ sessionId: 1, journey, firstRideCanceled: false });
    expect(restore2.immediateKind).toBeNull();
    expect(state.scheduled.size).toBe(3);
    expect(countAudibleDelivered()).toBe(2);

    // 15:23:00: znowu odwołany -> nadal BEZ kolejnego alertu
    nowMs = Date.parse('2026-12-16T15:23:00+01:00');
    const cancel3 = await controller.sync({ sessionId: 1, journey, firstRideCanceled: true });
    expect(cancel3.immediateKind).toBeNull();
    expect(state.scheduled.size).toBe(0);
    expect(countAudibleDelivered()).toBe(2);

    // Po upływie pełnego odstępu (>= 5 min od 15:21): przywrócenie po cichu, a potem prawdziwe ponowne odwołanie o 15:27 -> 1 alert
    nowMs = Date.parse('2026-12-16T15:26:30+01:00');
    const restore3 = await controller.sync({ sessionId: 1, journey, firstRideCanceled: false });
    expect(restore3.immediateKind).toBeNull();
    expect(state.scheduled.size).toBe(3);

    nowMs = Date.parse('2026-12-16T15:27:00+01:00');
    const cancelAfterCooldown = await controller.sync({
      sessionId: 1,
      journey,
      firstRideCanceled: true,
    });
    expect(cancelAfterCooldown.immediateKind).toBe('canceled');
    expect(state.scheduled.size).toBe(0);
    expect(countAudibleDelivered()).toBe(3);
  });
});

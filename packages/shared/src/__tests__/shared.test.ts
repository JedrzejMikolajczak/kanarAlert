import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  APP_NAME,
  AdminIncidentSchema,
  AdminIncidentsQuerySchema,
  ApiErrorResponseSchema,
  CATEGORIES,
  CATEGORIES_BY_ID,
  CATEGORY_IDS,
  ConfigResponseSchema,
  CreateIncidentBodySchema,
  DepartureSchema,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  HealthResponseSchema,
  IncidentResponseSchema,
  IncidentSchema,
  IncidentsQuerySchema,
  IncidentsResponseSchema,
  IsoDateTimeSchema,
  JourneyAlertSchema,
  LatLonSchema,
  LinesResponseSchema,
  LoginResponseSchema,
  NearbyStopsResponseSchema,
  PUBLIC_ENDPOINT_MOCKS,
  PlanRefreshBodySchema,
  PlanRefreshResponseSchema,
  PlanResponseSchema,
  RegisterBodySchema,
  RegisterResponseSchema,
  ReportSuggestionsResponseSchema,
  RideRefSchema,
  StopDeparturesQuerySchema,
  StopDeparturesResponseSchema,
  StopsQuerySchema,
  StopsResponseSchema,
  TICKET_REMINDER,
  formatZtmAttribution,
  haversine,
  mockDepartures,
  mockIncidentDetail,
  mockIncidents,
  mockLines,
  mockNearbyStops,
  mockPlan,
  mockPlanRefresh,
  mockReportSuggestions,
  mockStops,
} from '../index';

// Wszystkie 12 endpointów publicznych z tabeli w sekcji 5 backlogu.
const EXPECTED_PUBLIC_ENDPOINT_KEYS = [
  'config',
  'stops',
  'nearbyStops',
  'departures',
  'lines',
  'plan',
  'planRefresh',
  'reportSuggestions',
  'incidents',
  'incidentDetail',
  'register',
  'login',
] as const;

const MOCK_SCHEMAS: Record<string, z.ZodType> = {
  config: ConfigResponseSchema,
  stops: StopsResponseSchema,
  nearbyStops: NearbyStopsResponseSchema,
  departures: StopDeparturesResponseSchema,
  lines: LinesResponseSchema,
  plan: PlanResponseSchema,
  planRefresh: PlanRefreshResponseSchema,
  reportSuggestions: ReportSuggestionsResponseSchema,
  incidents: IncidentsResponseSchema,
  incidentDetail: IncidentResponseSchema,
  register: RegisterResponseSchema,
  login: LoginResponseSchema,
};

describe('PUBLIC_ENDPOINT_MOCKS', () => {
  it('covers all 11 public endpoints from section 5 and validates every mock against its schema', () => {
    expect(Object.keys(PUBLIC_ENDPOINT_MOCKS).sort()).toEqual(
      [...EXPECTED_PUBLIC_ENDPOINT_KEYS].sort(),
    );

    const mockEntries = Object.entries(PUBLIC_ENDPOINT_MOCKS);
    expect(mockEntries).toHaveLength(EXPECTED_PUBLIC_ENDPOINT_KEYS.length);

    for (const [key, mockData] of mockEntries) {
      const schema = MOCK_SCHEMAS[key];
      expect(schema, `Missing schema for mock "${key}"`).toBeDefined();
      const parsed = schema!.safeParse(mockData);
      expect(parsed.success, `Mock "${key}" failed validation`).toBe(true);
    }

    expect(Object.keys(MOCK_SCHEMAS).sort()).toEqual(Object.keys(PUBLIC_ENDPOINT_MOCKS).sort());
  });

  it('keeps stops, lines, journeys, and incidents consistent across mocks', () => {
    const stopIds = new Set(mockStops.stops.map((s) => s.id));
    const lineIds = new Set(mockLines.lines.map((l) => l.line));

    for (const stop of mockStops.stops) {
      for (const line of stop.lines) {
        expect(lineIds.has(line)).toBe(true);
      }
    }

    for (const nearby of mockNearbyStops.stops) {
      expect(stopIds.has(nearby.id)).toBe(true);
    }

    expect(stopIds.has(mockDepartures.stop.id)).toBe(true);
    for (const dep of mockDepartures.departures) {
      expect(lineIds.has(dep.line)).toBe(true);
    }

    expect(mockReportSuggestions.stop).not.toBeNull();
    expect(stopIds.has(mockReportSuggestions.stop!.id)).toBe(true);
    if (mockReportSuggestions.suggestedLine !== null) {
      expect(lineIds.has(mockReportSuggestions.suggestedLine)).toBe(true);
    }

    // Planer: bezpośrednie i z przesiadką, oraz warianty opóźnione, punktualne na żywo i rozkładowe
    expect(mockPlan.journeys.some((j) => j.transfers === 0)).toBe(true);
    expect(mockPlan.journeys.some((j) => j.transfers >= 1)).toBe(true);
    const rideLegs = mockPlan.journeys.flatMap((j) => j.legs.filter((l) => l.kind === 'ride'));
    expect(rideLegs.some((l) => l.realtime && l.delayS !== null && l.delayS > 0)).toBe(true);
    expect(rideLegs.some((l) => l.realtime && l.delayS === 0)).toBe(true);
    expect(rideLegs.some((l) => !l.realtime && l.delayS === null)).toBe(true);
    expect(mockPlanRefresh.journeys.length).toBeGreaterThanOrEqual(2);

    // Zgłoszenia: wszystkie kategorie i spójne id przystanków/linii
    const presentCategories = new Set(mockIncidents.incidents.map((i) => i.category));
    for (const category of CATEGORY_IDS) {
      expect(presentCategories.has(category)).toBe(true);
    }

    for (const incident of mockIncidents.incidents) {
      expect(stopIds.has(incident.stopGroupId)).toBe(true);
      if (incident.line !== null) {
        expect(lineIds.has(incident.line)).toBe(true);
      }
    }

    expect(mockIncidentDetail.id).toBe(mockIncidents.incidents[0]?.id);
  });
});

describe('contracts and privacy', () => {
  it('preserves APP_NAME and HealthResponseSchema', () => {
    expect(APP_NAME).toBe('KanarAlert');
    expect(HealthResponseSchema.parse({ status: 'ok', app: APP_NAME })).toEqual({
      status: 'ok',
      app: 'KanarAlert',
    });
  });

  it('rejects author field on public IncidentSchema and accepts it on AdminIncidentSchema', () => {
    const withAuthor = {
      ...mockIncidentDetail,
      author: {
        id: 'user-1',
        email: 'ania@kanaralert.test',
        blocked: false,
      },
    };

    expect(IncidentSchema.safeParse(withAuthor).success).toBe(false);
    expect(AdminIncidentSchema.safeParse(withAuthor).success).toBe(true);
  });

  it('validates JourneyAlertSchema strictly: allows breakdown/delay_detour, rejects ticket_control and author/vote fields', () => {
    const validAlert = {
      incidentId: 'inc-10',
      category: 'breakdown' as const,
      line: '13',
      stopName: 'Politechnika',
      legIndex: 0,
      confirmed: true,
      expiresAt: '2026-12-16T16:10:00+01:00',
    };
    expect(JourneyAlertSchema.safeParse(validAlert).success).toBe(true);
    expect(
      JourneyAlertSchema.safeParse({
        ...validAlert,
        category: 'delay_detour',
        line: null,
        confirmed: false,
      }).success,
    ).toBe(true);

    // ticket_control ani pozostałe kategorie nigdy nie przechodzą przez schemat alertów planera
    expect(
      JourneyAlertSchema.safeParse({ ...validAlert, category: 'ticket_control' }).success,
    ).toBe(false);
    expect(JourneyAlertSchema.safeParse({ ...validAlert, category: 'crowding' }).success).toBe(
      false,
    );

    // Brak danych autora i głosów per osoba (strictObject)
    expect(JourneyAlertSchema.safeParse({ ...validAlert, author: { id: 'u1' } }).success).toBe(
      false,
    );
    expect(JourneyAlertSchema.safeParse({ ...validAlert, confirms: 2 }).success).toBe(false);
    expect(JourneyAlertSchema.safeParse({ ...validAlert, userId: 'u1' }).success).toBe(false);
  });

  it('accepts ISO 8601 datetime with offset and rejects datetime without timezone', () => {
    expect(IsoDateTimeSchema.safeParse('2026-12-16T15:30:00+01:00').success).toBe(true);
    expect(IsoDateTimeSchema.safeParse('2026-12-16T15:30:00').success).toBe(false);
    expect(IsoDateTimeSchema.safeParse('2026-12-16').success).toBe(false);
  });

  it('requires delayS and line to be nullable rather than optional', () => {
    const departureWithoutDelay = {
      line: '5',
      mode: 'tram' as const,
      headsign: 'Górczyn PKM',
      scheduledAt: '2026-12-16T15:31:00+01:00',
      expectedAt: '2026-12-16T15:31:00+01:00',
      realtime: false,
    };
    expect(DepartureSchema.safeParse(departureWithoutDelay).success).toBe(false);
    expect(DepartureSchema.safeParse({ ...departureWithoutDelay, delayS: null }).success).toBe(
      true,
    );

    const incidentBodyWithoutLine = {
      category: 'ticket_control' as const,
      stopGroupId: 'stop-rondo-kaponiera',
    };
    expect(CreateIncidentBodySchema.safeParse(incidentBodyWithoutLine).success).toBe(false);
    expect(
      CreateIncidentBodySchema.safeParse({ ...incidentBodyWithoutLine, line: null }).success,
    ).toBe(true);
  });

  it('parses URL query schemas with coercion, defaults, and repeated categories', () => {
    expect(StopsQuerySchema.parse({})).toEqual({ q: '', limit: 10 });
    expect(StopsQuerySchema.parse({ q: 'sroda', limit: '25' })).toEqual({ q: 'sroda', limit: 25 });
    expect(StopsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(StopsQuerySchema.safeParse({ limit: '51' }).success).toBe(false);

    expect(StopDeparturesQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(StopDeparturesQuerySchema.parse({ limit: '15' })).toEqual({ limit: 15 });

    expect(IncidentsQuerySchema.parse({})).toEqual({ category: undefined, line: undefined });
    expect(IncidentsQuerySchema.parse({ category: 'ticket_control', line: '5' })).toEqual({
      category: ['ticket_control'],
      line: '5',
    });
    expect(IncidentsQuerySchema.parse({ category: ['ticket_control', 'breakdown'] })).toEqual({
      category: ['ticket_control', 'breakdown'],
      line: undefined,
    });
    expect(IncidentsQuerySchema.safeParse({ category: 'unknown' }).success).toBe(false);

    expect(AdminIncidentsQuerySchema.parse({ status: '' })).toEqual({ status: undefined });
    expect(AdminIncidentsQuerySchema.parse({ status: 'removed' })).toEqual({ status: 'removed' });
  });

  it('rejects invalid inputs (category, acceptTerms, password, coordinates)', () => {
    expect(
      CreateIncidentBodySchema.safeParse({
        category: 'nonexistent',
        stopGroupId: 'stop-rondo-kaponiera',
        line: '5',
      }).success,
    ).toBe(false);

    expect(
      RegisterBodySchema.safeParse({
        email: 'ania@kanaralert.test',
        password: 'password123',
        acceptTerms: false,
        termsVersion: '2026-12-demo-1',
      }).success,
    ).toBe(false);

    expect(
      RegisterBodySchema.safeParse({
        email: 'ania@kanaralert.test',
        password: 'short77',
        acceptTerms: true,
        termsVersion: '2026-12-demo-1',
      }).success,
    ).toBe(false);

    expect(
      RegisterBodySchema.safeParse({
        email: 'ania@kanaralert.test',
        password: 'password123',
        acceptTerms: true,
        termsVersion: '2026-12-demo-1',
      }).success,
    ).toBe(true);

    expect(LatLonSchema.safeParse({ lat: 91, lon: 16.9 }).success).toBe(false);
    expect(LatLonSchema.safeParse({ lat: -91, lon: 16.9 }).success).toBe(false);
    expect(LatLonSchema.safeParse({ lat: 52.4, lon: 181 }).success).toBe(false);
    expect(LatLonSchema.safeParse({ lat: 52.4, lon: -181 }).success).toBe(false);

    // RideRef i PlanRefreshBody
    expect(
      RideRefSchema.safeParse({
        tripId: 'T1',
        serviceDate: '2026-12-16',
        fromStopSequence: 2,
        toStopSequence: 2,
      }).success,
    ).toBe(false);
    expect(
      RideRefSchema.safeParse({
        tripId: 'T1',
        serviceDate: '20261216',
        fromStopSequence: 1,
        toStopSequence: 2,
      }).success,
    ).toBe(false);
    expect(
      PlanRefreshBodySchema.safeParse({
        journeys: [],
      }).success,
    ).toBe(false);
    expect(
      PlanRefreshBodySchema.safeParse({
        journeys: [
          {
            id: 'j1',
            rides: [
              {
                tripId: 'T1',
                serviceDate: '2026-12-16',
                fromStopSequence: 0,
                toStopSequence: 3,
              },
            ],
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('validates error codes, HTTP statuses, Polish messages, and REPORT_LIMIT retryAt', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(ERROR_MESSAGES[code].length).toBeGreaterThan(0);
    }

    expect(
      ApiErrorResponseSchema.safeParse({
        error: { code: 'VALIDATION', message: ERROR_MESSAGES.VALIDATION },
      }).success,
    ).toBe(true);

    expect(ERROR_HTTP_STATUS.INTERNAL).toBe(500);
    expect(
      ApiErrorResponseSchema.safeParse({
        error: { code: 'INTERNAL', message: ERROR_MESSAGES.INTERNAL },
      }).success,
    ).toBe(true);

    expect(
      ApiErrorResponseSchema.safeParse({
        error: {
          code: 'REPORT_LIMIT',
          message: ERROR_MESSAGES.REPORT_LIMIT,
          retryAt: '2026-12-16T16:15:00+01:00',
        },
      }).success,
    ).toBe(true);

    expect(
      ApiErrorResponseSchema.safeParse({
        error: {
          code: 'REPORT_LIMIT',
          message: ERROR_MESSAGES.REPORT_LIMIT,
        },
      }).success,
    ).toBe(false);
  });
});

describe('categories and texts', () => {
  it('exposes all categories with metadata and exact required legal texts', () => {
    expect(CATEGORIES).toHaveLength(CATEGORY_IDS.length);
    for (const id of CATEGORY_IDS) {
      const cat = CATEGORIES_BY_ID[id];
      expect(cat.id).toBe(id);
      expect(cat.label.length).toBeGreaterThan(0);
      expect(cat.ttlS).toBeGreaterThan(0);
      expect(cat.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(cat.icon.length).toBeGreaterThan(0);
    }

    expect(TICKET_REMINDER).toBe(
      'Pamiętaj o ważnym bilecie. KanarAlert informuje o sytuacji w komunikacji i nie zachęca do jazdy bez biletu.',
    );
    expect(formatZtmAttribution('15.12.2026')).toBe(
      'Dane: ZTM Poznań, aktualizacja 15.12.2026. Dane zostały przetworzone.',
    );
  });
});

describe('haversine', () => {
  it('returns 0 for identical coordinates', () => {
    expect(haversine({ lat: 52.4079, lon: 16.9125 }, { lat: 52.4079, lon: 16.9125 })).toBe(0);
  });

  it('computes accurate known distances in meters', () => {
    // 1 stopień szerokości geograficznej na równiku ≈ 111 195 m
    const oneDegreeLat = haversine({ lat: 0, lon: 0 }, { lat: 1, lon: 0 });
    expect(oneDegreeLat).toBeGreaterThan(111_150);
    expect(oneDegreeLat).toBeLessThan(111_250);

    // Rondo Kaponiera -> Poznań Główny ≈ 646 m
    const poznanDistance = haversine(
      { lat: 52.4079, lon: 16.9125 },
      { lat: 52.4021, lon: 16.9119 },
    );
    expect(poznanDistance).toBeGreaterThan(620);
    expect(poznanDistance).toBeLessThan(670);
  });
});

/**
 * Przykładowe dane mock dla endpointów publicznych API KanarAlert.
 * UWAGA: To nie jest prawdziwy rozkład jazdy ZTM Poznań — służą wyłącznie
 * do pracy nad aplikacją i testów kontraktów bez działającego backendu.
 * Wszystkie czasy są statyczne wokół DEMO_NOW (bez Date.now() i new Date()).
 */

import type {
  ConfigResponse,
  IncidentResponse,
  IncidentsResponse,
  LinesResponse,
  LoginResponse,
  NearbyStopsResponse,
  PlanRefreshResponse,
  PlanResponse,
  RegisterResponse,
  ReportSuggestionsResponse,
  StopDeparturesResponse,
  StopGroup,
  StopsResponse,
} from '../contracts';
import { haversine } from '../geo';
import { formatZtmAttribution } from '../texts';

export const DEMO_NOW = '2026-12-16T15:30:00+01:00';

export const DEMO_LOCATION = {
  lat: 52.4079,
  lon: 16.9125,
} as const;

const STOP_RONDO_KAPONIERA: StopGroup = {
  id: 'stop-rondo-kaponiera',
  name: 'Rondo Kaponiera',
  lat: 52.4079,
  lon: 16.9125,
  lines: ['5', '8', '12', '13', '15', '16', '169'],
};

const STOP_POLITECHNIKA: StopGroup = {
  id: 'stop-politechnika',
  name: 'Politechnika',
  lat: 52.4036,
  lon: 16.9494,
  lines: ['5', '13', '16', '174'],
};

const STOP_OS_SOBIESKIEGO: StopGroup = {
  id: 'stop-os-sobieskiego',
  name: 'Os. Sobieskiego',
  lat: 52.4638,
  lon: 16.9142,
  lines: ['12', '14', '15', '16', '169', '174'],
};

const STOP_MOST_TEATRALNY: StopGroup = {
  id: 'stop-most-teatralny',
  name: 'Most Teatralny',
  lat: 52.4119,
  lon: 16.9127,
  lines: ['8', '12', '14', '15', '16', '169'],
};

const STOP_RONDO_SRODKA: StopGroup = {
  id: 'stop-rondo-srodka',
  name: 'Rondo Śródka',
  lat: 52.4092,
  lon: 16.9571,
  lines: ['6', '8', '17', '174'],
};

const STOP_POZNAN_GLOWNY: StopGroup = {
  id: 'stop-poznan-glowny',
  name: 'Poznań Główny',
  lat: 52.4021,
  lon: 16.9119,
  lines: ['5', '6', '12', '14'],
};

const ALL_MOCK_STOPS: StopGroup[] = [
  STOP_RONDO_KAPONIERA,
  STOP_MOST_TEATRALNY,
  STOP_POZNAN_GLOWNY,
  STOP_POLITECHNIKA,
  STOP_RONDO_SRODKA,
  STOP_OS_SOBIESKIEGO,
];

export const mockConfig: ConfigResponse = {
  serverTime: DEMO_NOW,
  demoMode: true,
  demoLocation: DEMO_LOCATION,
  termsVersion: '2026-12-demo-1',
  gtfs: {
    validFrom: '2026-12-15',
    validTo: '2026-12-23',
    updatedAt: '2026-12-15T06:00:00+01:00',
    attribution: formatZtmAttribution('15.12.2026'),
  },
};

export const mockStops: StopsResponse = {
  stops: ALL_MOCK_STOPS,
};

export const mockNearbyStops: NearbyStopsResponse = {
  stops: [STOP_RONDO_KAPONIERA, STOP_MOST_TEATRALNY, STOP_POZNAN_GLOWNY].map((stop) => ({
    ...stop,
    distanceM: Math.round(haversine(DEMO_LOCATION, stop)),
  })),
};

export const mockLines: LinesResponse = {
  lines: [
    { line: '5', mode: 'tram', color: '#0066B3' },
    { line: '6', mode: 'tram', color: '#008C45' },
    { line: '8', mode: 'tram', color: '#D9531E' },
    { line: '12', mode: 'tram', color: '#6D28D9' },
    { line: '13', mode: 'tram', color: '#0284C7' },
    { line: '14', mode: 'tram', color: '#B45309' },
    { line: '15', mode: 'tram', color: '#0F766E' },
    { line: '16', mode: 'tram', color: '#1D4ED8' },
    { line: '17', mode: 'tram', color: '#BE185D' },
    { line: '169', mode: 'bus', color: '#334155' },
    { line: '174', mode: 'bus', color: '#475569' },
  ],
};

export const mockDepartures: StopDeparturesResponse = {
  stop: STOP_RONDO_KAPONIERA,
  departures: [
    {
      line: '5',
      mode: 'tram',
      headsign: 'Górczyn PKM',
      scheduledAt: '2026-12-16T15:31:00+01:00',
      expectedAt: '2026-12-16T15:33:00+01:00',
      delayS: 120,
      realtime: true,
    },
    {
      line: '15',
      mode: 'tram',
      headsign: 'Os. Sobieskiego',
      scheduledAt: '2026-12-16T15:34:00+01:00',
      expectedAt: '2026-12-16T15:34:00+01:00',
      delayS: 0,
      realtime: true,
    },
    {
      line: '16',
      mode: 'tram',
      headsign: 'Os. Sobieskiego',
      scheduledAt: '2026-12-16T15:37:00+01:00',
      expectedAt: '2026-12-16T15:37:00+01:00',
      delayS: null,
      realtime: false,
    },
    {
      line: '169',
      mode: 'bus',
      headsign: 'Os. Kopernika',
      scheduledAt: '2026-12-16T15:40:00+01:00',
      expectedAt: '2026-12-16T15:43:00+01:00',
      delayS: 180,
      realtime: true,
    },
  ],
};

export const mockPlan: PlanResponse = {
  journeys: [
    // 1. Połączenie opóźnione na żywo: Politechnika -> Os. Sobieskiego (tramwaj 16, +3 min)
    {
      id: 'journey-direct-16',
      departAt: '2026-12-16T15:36:00+01:00',
      arriveAt: '2026-12-16T15:57:00+01:00',
      durationS: 21 * 60,
      transfers: 0,
      walkM: 120,
      legs: [
        {
          kind: 'walk',
          from: 'Politechnika',
          to: 'Politechnika (peron)',
          departAt: '2026-12-16T15:36:00+01:00',
          arriveAt: '2026-12-16T15:38:00+01:00',
          distanceM: 120,
          path: [
            { lat: 52.4034, lon: 16.95 },
            { lat: 52.4036, lon: 16.9494 },
          ],
        },
        {
          kind: 'ride',
          line: '16',
          mode: 'tram',
          headsign: 'Os. Sobieskiego',
          color: '#1D4ED8',
          from: 'Politechnika',
          to: 'Os. Sobieskiego',
          departAt: '2026-12-16T15:38:00+01:00',
          arriveAt: '2026-12-16T15:57:00+01:00',
          scheduledDepartAt: '2026-12-16T15:35:00+01:00',
          scheduledArriveAt: '2026-12-16T15:54:00+01:00',
          delayS: 180,
          realtime: true,
          ref: {
            tripId: 'mock-trip-16-1535',
            serviceDate: '2026-12-16',
            fromStopSequence: 1,
            toStopSequence: 4,
          },
          stops: [
            {
              name: 'Politechnika',
              at: '2026-12-16T15:38:00+01:00',
              scheduledAt: '2026-12-16T15:35:00+01:00',
            },
            {
              name: 'Rondo Kaponiera',
              at: '2026-12-16T15:45:00+01:00',
              scheduledAt: '2026-12-16T15:42:00+01:00',
            },
            {
              name: 'Most Teatralny',
              at: '2026-12-16T15:47:00+01:00',
              scheduledAt: '2026-12-16T15:44:00+01:00',
            },
            {
              name: 'Os. Sobieskiego',
              at: '2026-12-16T15:57:00+01:00',
              scheduledAt: '2026-12-16T15:54:00+01:00',
            },
          ],
          path: [
            { lat: 52.4036, lon: 16.9494 },
            { lat: 52.4079, lon: 16.9125 },
            { lat: 52.4119, lon: 16.9127 },
            { lat: 52.4638, lon: 16.9142 },
          ],
        },
      ],
      alerts: [],
    },
    // 2. Połączenie punktualne na żywo z przesiadką: Politechnika -> Rondo Kaponiera (5) -> Os. Sobieskiego (15)
    {
      id: 'journey-transfer-5-15',
      departAt: '2026-12-16T15:36:00+01:00',
      arriveAt: '2026-12-16T16:02:00+01:00',
      durationS: 26 * 60,
      transfers: 1,
      walkM: 180,
      legs: [
        {
          kind: 'ride',
          line: '5',
          mode: 'tram',
          headsign: 'Górczyn PKM',
          color: '#0066B3',
          from: 'Politechnika',
          to: 'Rondo Kaponiera',
          departAt: '2026-12-16T15:36:00+01:00',
          arriveAt: '2026-12-16T15:44:00+01:00',
          scheduledDepartAt: '2026-12-16T15:36:00+01:00',
          scheduledArriveAt: '2026-12-16T15:44:00+01:00',
          delayS: 0,
          realtime: true,
          ref: {
            tripId: 'mock-trip-5-1536',
            serviceDate: '2026-12-16',
            fromStopSequence: 2,
            toStopSequence: 6,
          },
          stops: [
            {
              name: 'Politechnika',
              at: '2026-12-16T15:36:00+01:00',
              scheduledAt: '2026-12-16T15:36:00+01:00',
            },
            {
              name: 'Rondo Kaponiera',
              at: '2026-12-16T15:44:00+01:00',
              scheduledAt: '2026-12-16T15:44:00+01:00',
            },
          ],
          path: [
            { lat: 52.4036, lon: 16.9494 },
            { lat: 52.4079, lon: 16.9125 },
          ],
        },
        {
          kind: 'walk',
          from: 'Rondo Kaponiera (peron 1)',
          to: 'Rondo Kaponiera (peron 3)',
          departAt: '2026-12-16T15:44:00+01:00',
          arriveAt: '2026-12-16T15:47:00+01:00',
          distanceM: 180,
          path: [
            { lat: 52.4079, lon: 16.9125 },
            { lat: 52.4081, lon: 16.9128 },
          ],
        },
        {
          kind: 'ride',
          line: '15',
          mode: 'tram',
          headsign: 'Os. Sobieskiego',
          color: '#0F766E',
          from: 'Rondo Kaponiera',
          to: 'Os. Sobieskiego',
          departAt: '2026-12-16T15:49:00+01:00',
          arriveAt: '2026-12-16T16:02:00+01:00',
          scheduledDepartAt: '2026-12-16T15:49:00+01:00',
          scheduledArriveAt: '2026-12-16T16:02:00+01:00',
          delayS: 0,
          realtime: true,
          ref: {
            tripId: 'mock-trip-15-1549',
            serviceDate: '2026-12-16',
            fromStopSequence: 5,
            toStopSequence: 12,
          },
          stops: [
            {
              name: 'Rondo Kaponiera',
              at: '2026-12-16T15:49:00+01:00',
              scheduledAt: '2026-12-16T15:49:00+01:00',
            },
            {
              name: 'Most Teatralny',
              at: '2026-12-16T15:51:00+01:00',
              scheduledAt: '2026-12-16T15:51:00+01:00',
            },
            {
              name: 'Os. Sobieskiego',
              at: '2026-12-16T16:02:00+01:00',
              scheduledAt: '2026-12-16T16:02:00+01:00',
            },
          ],
          path: [
            { lat: 52.4079, lon: 16.9125 },
            { lat: 52.4119, lon: 16.9127 },
            { lat: 52.4638, lon: 16.9142 },
          ],
        },
      ],
      alerts: [
        {
          incidentId: 'inc-03',
          category: 'delay_detour',
          line: '15',
          stopName: 'Most Teatralny',
          legIndex: 2,
          confirmed: false,
          expiresAt: '2026-12-16T16:00:00+01:00',
        },
      ],
    },
    // 3. Połączenie z samego rozkładu (brak danych na żywo): Politechnika -> Os. Sobieskiego (tramwaj 16)
    {
      id: 'journey-direct-16-scheduled',
      departAt: '2026-12-16T15:50:00+01:00',
      arriveAt: '2026-12-16T16:09:00+01:00',
      durationS: 19 * 60,
      transfers: 0,
      walkM: 0,
      legs: [
        {
          kind: 'ride',
          line: '16',
          mode: 'tram',
          headsign: 'Os. Sobieskiego',
          color: '#1D4ED8',
          from: 'Politechnika',
          to: 'Os. Sobieskiego',
          departAt: '2026-12-16T15:50:00+01:00',
          arriveAt: '2026-12-16T16:09:00+01:00',
          scheduledDepartAt: '2026-12-16T15:50:00+01:00',
          scheduledArriveAt: '2026-12-16T16:09:00+01:00',
          delayS: null,
          realtime: false,
          ref: {
            tripId: 'mock-trip-16-1550',
            serviceDate: '2026-12-16',
            fromStopSequence: 1,
            toStopSequence: 4,
          },
          stops: [
            {
              name: 'Politechnika',
              at: '2026-12-16T15:50:00+01:00',
              scheduledAt: '2026-12-16T15:50:00+01:00',
            },
            {
              name: 'Rondo Kaponiera',
              at: '2026-12-16T15:57:00+01:00',
              scheduledAt: '2026-12-16T15:57:00+01:00',
            },
            {
              name: 'Most Teatralny',
              at: '2026-12-16T15:59:00+01:00',
              scheduledAt: '2026-12-16T15:59:00+01:00',
            },
            {
              name: 'Os. Sobieskiego',
              at: '2026-12-16T16:09:00+01:00',
              scheduledAt: '2026-12-16T16:09:00+01:00',
            },
          ],
          path: [
            { lat: 52.4036, lon: 16.9494 },
            { lat: 52.4079, lon: 16.9125 },
            { lat: 52.4119, lon: 16.9127 },
            { lat: 52.4638, lon: 16.9142 },
          ],
        },
      ],
      alerts: [],
    },
  ],
};

export const mockPlanRefresh: PlanRefreshResponse = {
  journeys: [
    {
      id: 'journey-direct-16',
      found: true,
      rides: [
        {
          ref: {
            tripId: 'mock-trip-16-1535',
            serviceDate: '2026-12-16',
            fromStopSequence: 1,
            toStopSequence: 4,
          },
          departAt: '2026-12-16T15:39:00+01:00',
          arriveAt: '2026-12-16T15:58:00+01:00',
          scheduledDepartAt: '2026-12-16T15:35:00+01:00',
          scheduledArriveAt: '2026-12-16T15:54:00+01:00',
          delayS: 240,
          realtime: true,
          canceled: false,
          stops: [
            {
              name: 'Politechnika',
              at: '2026-12-16T15:39:00+01:00',
              scheduledAt: '2026-12-16T15:35:00+01:00',
            },
            {
              name: 'Rondo Kaponiera',
              at: '2026-12-16T15:46:00+01:00',
              scheduledAt: '2026-12-16T15:42:00+01:00',
            },
            {
              name: 'Most Teatralny',
              at: '2026-12-16T15:48:00+01:00',
              scheduledAt: '2026-12-16T15:44:00+01:00',
            },
            {
              name: 'Os. Sobieskiego',
              at: '2026-12-16T15:58:00+01:00',
              scheduledAt: '2026-12-16T15:54:00+01:00',
            },
          ],
        },
      ],
      missedTransferIndex: null,
      alerts: [],
    },
    {
      id: 'journey-transfer-5-15',
      found: true,
      rides: [
        {
          ref: {
            tripId: 'mock-trip-5-1536',
            serviceDate: '2026-12-16',
            fromStopSequence: 2,
            toStopSequence: 6,
          },
          departAt: '2026-12-16T15:42:00+01:00',
          arriveAt: '2026-12-16T15:50:00+01:00',
          scheduledDepartAt: '2026-12-16T15:36:00+01:00',
          scheduledArriveAt: '2026-12-16T15:44:00+01:00',
          delayS: 360,
          realtime: true,
          canceled: false,
          stops: [
            {
              name: 'Politechnika',
              at: '2026-12-16T15:42:00+01:00',
              scheduledAt: '2026-12-16T15:36:00+01:00',
            },
            {
              name: 'Rondo Kaponiera',
              at: '2026-12-16T15:50:00+01:00',
              scheduledAt: '2026-12-16T15:44:00+01:00',
            },
          ],
        },
        {
          ref: {
            tripId: 'mock-trip-15-1549',
            serviceDate: '2026-12-16',
            fromStopSequence: 5,
            toStopSequence: 12,
          },
          departAt: '2026-12-16T15:49:00+01:00',
          arriveAt: '2026-12-16T16:02:00+01:00',
          scheduledDepartAt: '2026-12-16T15:49:00+01:00',
          scheduledArriveAt: '2026-12-16T16:02:00+01:00',
          delayS: 0,
          realtime: true,
          canceled: false,
          stops: [
            {
              name: 'Rondo Kaponiera',
              at: '2026-12-16T15:49:00+01:00',
              scheduledAt: '2026-12-16T15:49:00+01:00',
            },
            {
              name: 'Most Teatralny',
              at: '2026-12-16T15:51:00+01:00',
              scheduledAt: '2026-12-16T15:51:00+01:00',
            },
            {
              name: 'Os. Sobieskiego',
              at: '2026-12-16T16:02:00+01:00',
              scheduledAt: '2026-12-16T16:02:00+01:00',
            },
          ],
        },
      ],
      missedTransferIndex: 0,
      alerts: [
        {
          incidentId: 'inc-03',
          category: 'delay_detour',
          line: '15',
          stopName: 'Most Teatralny',
          legIndex: 1,
          confirmed: false,
          expiresAt: '2026-12-16T16:00:00+01:00',
        },
      ],
    },
  ],
};

export const mockReportSuggestions: ReportSuggestionsResponse = {
  stop: STOP_RONDO_KAPONIERA,
  lines: [
    { line: '5', headsign: 'Górczyn PKM' },
    { line: '15', headsign: 'Os. Sobieskiego' },
    { line: '16', headsign: 'Os. Sobieskiego' },
    { line: '169', headsign: 'Os. Kopernika' },
  ],
  suggestedLine: '5',
};

export const mockIncidents: IncidentsResponse = {
  incidents: [
    {
      id: 'inc-01',
      lat: STOP_RONDO_KAPONIERA.lat,
      lon: STOP_RONDO_KAPONIERA.lon,
      category: 'ticket_control',
      line: '5',
      stopGroupId: STOP_RONDO_KAPONIERA.id,
      stopName: STOP_RONDO_KAPONIERA.name,
      createdAt: '2026-12-16T15:24:00+01:00',
      expiresAt: '2026-12-16T15:44:00+01:00',
      status: 'active',
      confirms: 3,
      rejects: 0,
      myVote: null,
      isMine: false,
    },
    {
      id: 'inc-02',
      lat: STOP_MOST_TEATRALNY.lat,
      lon: STOP_MOST_TEATRALNY.lon,
      category: 'breakdown',
      line: '12',
      stopGroupId: STOP_MOST_TEATRALNY.id,
      stopName: STOP_MOST_TEATRALNY.name,
      createdAt: '2026-12-16T15:10:00+01:00',
      expiresAt: '2026-12-16T16:10:00+01:00',
      status: 'active',
      confirms: 4,
      rejects: 1,
      myVote: 'confirm',
      isMine: false,
    },
    {
      id: 'inc-03',
      lat: STOP_RONDO_SRODKA.lat,
      lon: STOP_RONDO_SRODKA.lon,
      category: 'delay_detour',
      line: '8',
      stopGroupId: STOP_RONDO_SRODKA.id,
      stopName: STOP_RONDO_SRODKA.name,
      createdAt: '2026-12-16T15:15:00+01:00',
      expiresAt: '2026-12-16T16:00:00+01:00',
      status: 'active',
      confirms: 2,
      rejects: 0,
      myVote: null,
      isMine: false,
    },
    {
      id: 'inc-04',
      lat: STOP_POLITECHNIKA.lat,
      lon: STOP_POLITECHNIKA.lon,
      category: 'crowding',
      line: '16',
      stopGroupId: STOP_POLITECHNIKA.id,
      stopName: STOP_POLITECHNIKA.name,
      createdAt: '2026-12-16T15:25:00+01:00',
      expiresAt: '2026-12-16T15:40:00+01:00',
      status: 'active',
      confirms: 1,
      rejects: 2,
      myVote: null,
      isMine: false,
    },
    {
      id: 'inc-05',
      lat: STOP_OS_SOBIESKIEGO.lat,
      lon: STOP_OS_SOBIESKIEGO.lon,
      category: 'vehicle_fault',
      line: '15',
      stopGroupId: STOP_OS_SOBIESKIEGO.id,
      stopName: STOP_OS_SOBIESKIEGO.name,
      createdAt: '2026-12-16T15:05:00+01:00',
      expiresAt: '2026-12-16T16:05:00+01:00',
      status: 'active',
      confirms: 1,
      rejects: 0,
      myVote: null,
      isMine: true,
    },
    {
      id: 'inc-06',
      lat: STOP_POZNAN_GLOWNY.lat,
      lon: STOP_POZNAN_GLOWNY.lon,
      category: 'danger',
      line: null,
      stopGroupId: STOP_POZNAN_GLOWNY.id,
      stopName: STOP_POZNAN_GLOWNY.name,
      createdAt: '2026-12-16T15:20:00+01:00',
      expiresAt: '2026-12-16T15:50:00+01:00',
      status: 'active',
      confirms: 2,
      rejects: 0,
      myVote: null,
      isMine: false,
    },
  ],
};

export const mockIncidentDetail: IncidentResponse = mockIncidents.incidents[0]!;

export const mockRegister: RegisterResponse = {
  token: 'mock-token-not-a-secret-ania',
  user: {
    id: 'user-ania',
    email: 'ania@kanaralert.test',
    role: 'user',
    blocked: false,
  },
};

export const mockLogin: LoginResponse = {
  token: 'mock-token-not-a-secret-ania',
  user: {
    id: 'user-ania',
    email: 'ania@kanaralert.test',
    role: 'user',
    blocked: false,
  },
};

export const PUBLIC_ENDPOINT_MOCKS = {
  config: mockConfig,
  stops: mockStops,
  nearbyStops: mockNearbyStops,
  departures: mockDepartures,
  lines: mockLines,
  plan: mockPlan,
  planRefresh: mockPlanRefresh,
  reportSuggestions: mockReportSuggestions,
  incidents: mockIncidents,
  incidentDetail: mockIncidentDetail,
  register: mockRegister,
  login: mockLogin,
} as const;

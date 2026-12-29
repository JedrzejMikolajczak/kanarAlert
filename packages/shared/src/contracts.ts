import { z } from 'zod';
import { CATEGORY_IDS, INCIDENT_STATUSES } from './categories';
import { ERROR_CODES } from './texts';

export const APP_NAME = 'KanarAlert';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  app: z.string().min(1),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

// --- Typy podstawowe ---

export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
export type IsoDateTime = z.infer<typeof IsoDateTimeSchema>;

export const IsoDateSchema = z.iso.date();
export type IsoDate = z.infer<typeof IsoDateSchema>;

export const LatSchema = z.number().min(-90).max(90);
export const LonSchema = z.number().min(-180).max(180);

export const LatLonSchema = z.object({
  lat: LatSchema,
  lon: LonSchema,
});
export type LatLon = z.infer<typeof LatLonSchema>;

export const CategoryIdSchema = z.enum(CATEGORY_IDS);
export type CategoryId = z.infer<typeof CategoryIdSchema>;

export const IncidentStatusSchema = z.enum(INCIDENT_STATUSES);
export type IncidentStatus = z.infer<typeof IncidentStatusSchema>;

export const TransportModeSchema = z.enum(['tram', 'bus']);
export type TransportMode = z.infer<typeof TransportModeSchema>;

export const VoteValueSchema = z.enum(['confirm', 'reject']);
export type VoteValue = z.infer<typeof VoteValueSchema>;

export const UserRoleSchema = z.enum(['user', 'admin']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

// --- Modele domenowe ---

export const StopGroupSchema = LatLonSchema.extend({
  id: z.string().min(1),
  name: z.string().min(1),
  lines: z.array(z.string().min(1)),
});
export type StopGroup = z.infer<typeof StopGroupSchema>;

export const NearbyStopGroupSchema = StopGroupSchema.extend({
  distanceM: z.number().min(0),
});
export type NearbyStopGroup = z.infer<typeof NearbyStopGroupSchema>;

export const PlaceInputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stop'),
    stopGroupId: z.string().min(1),
  }),
  LatLonSchema.extend({
    type: z.literal('point'),
    label: z.string().min(1),
  }),
]);
export type PlaceInput = z.infer<typeof PlaceInputSchema>;

export const WalkLegSchema = z.object({
  kind: z.literal('walk'),
  from: z.string().min(1),
  to: z.string().min(1),
  departAt: IsoDateTimeSchema,
  arriveAt: IsoDateTimeSchema,
  distanceM: z.number().min(0),
  path: z.array(LatLonSchema),
});
export type WalkLeg = z.infer<typeof WalkLegSchema>;

export const RideRefSchema = z
  .object({
    tripId: z.string().min(1),
    serviceDate: IsoDateSchema,
    fromStopSequence: z.number().int().min(0),
    toStopSequence: z.number().int().min(0),
  })
  .refine((ref) => ref.toStopSequence > ref.fromStopSequence, {
    message: 'toStopSequence must be greater than fromStopSequence',
  });
export type RideRef = z.infer<typeof RideRefSchema>;

export const RideLegStopSchema = z.object({
  name: z.string().min(1),
  at: IsoDateTimeSchema,
  scheduledAt: IsoDateTimeSchema,
});
export type RideLegStop = z.infer<typeof RideLegStopSchema>;

export const RideLegSchema = z.object({
  kind: z.literal('ride'),
  line: z.string().min(1),
  mode: TransportModeSchema,
  headsign: z.string().min(1),
  color: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  departAt: IsoDateTimeSchema,
  arriveAt: IsoDateTimeSchema,
  scheduledDepartAt: IsoDateTimeSchema,
  scheduledArriveAt: IsoDateTimeSchema,
  delayS: z.number().int().nullable(),
  realtime: z.boolean(),
  ref: RideRefSchema,
  stops: z.array(RideLegStopSchema),
  path: z.array(LatLonSchema),
});
export type RideLeg = z.infer<typeof RideLegSchema>;

export const LegSchema = z.discriminatedUnion('kind', [WalkLegSchema, RideLegSchema]);
export type Leg = z.infer<typeof LegSchema>;

export const PLANNER_ALERT_CATEGORIES = ['breakdown', 'delay_detour'] as const;
export const PlannerAlertCategorySchema = z.enum(PLANNER_ALERT_CATEGORIES);
export type PlannerAlertCategory = z.infer<typeof PlannerAlertCategorySchema>;

// Publiczne utrudnienie przy połączeniu nie może zawierać autora ani głosów per osoba.
export const JourneyAlertSchema = z.strictObject({
  incidentId: z.string().min(1),
  category: PlannerAlertCategorySchema,
  line: z.string().min(1).nullable(),
  stopName: z.string().min(1),
  legIndex: z.number().int().min(0),
  confirmed: z.boolean(),
  expiresAt: IsoDateTimeSchema,
});
export type JourneyAlert = z.infer<typeof JourneyAlertSchema>;

export const JourneySchema = z.object({
  id: z.string().min(1),
  departAt: IsoDateTimeSchema,
  arriveAt: IsoDateTimeSchema,
  durationS: z.number().int().min(0),
  transfers: z.number().int().min(0),
  walkM: z.number().min(0),
  legs: z.array(LegSchema).min(1),
  alerts: z.array(JourneyAlertSchema),
});
export type Journey = z.infer<typeof JourneySchema>;

export const DepartureSchema = z.object({
  line: z.string().min(1),
  mode: TransportModeSchema,
  headsign: z.string().min(1),
  scheduledAt: IsoDateTimeSchema,
  expectedAt: IsoDateTimeSchema,
  delayS: z.number().int().nullable(),
  realtime: z.boolean(),
});
export type Departure = z.infer<typeof DepartureSchema>;

const incidentBaseShape = {
  id: z.string().min(1),
  lat: LatSchema,
  lon: LonSchema,
  category: CategoryIdSchema,
  line: z.string().min(1).nullable(),
  stopGroupId: z.string().min(1),
  stopName: z.string().min(1),
  createdAt: IsoDateTimeSchema,
  expiresAt: IsoDateTimeSchema,
  status: IncidentStatusSchema,
  confirms: z.number().int().min(0),
  rejects: z.number().int().min(0),
  myVote: VoteValueSchema.nullable(),
  isMine: z.boolean(),
};

// Publiczne zgłoszenie nie może zawierać pola author ani danych osobowych.
export const IncidentSchema = z.strictObject(incidentBaseShape);
export type Incident = z.infer<typeof IncidentSchema>;

export const IncidentAuthorSchema = z.strictObject({
  id: z.string().min(1),
  email: z.email(),
  blocked: z.boolean(),
});
export type IncidentAuthor = z.infer<typeof IncidentAuthorSchema>;

export const AdminIncidentSchema = z.strictObject({
  ...incidentBaseShape,
  author: IncidentAuthorSchema,
});
export type AdminIncident = z.infer<typeof AdminIncidentSchema>;

export const UserSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  role: UserRoleSchema,
  blocked: z.boolean(),
});
export type User = z.infer<typeof UserSchema>;

export const LineSummarySchema = z.object({
  line: z.string().min(1),
  mode: TransportModeSchema,
  color: z.string().min(1),
});
export type LineSummary = z.infer<typeof LineSummarySchema>;

export const SuggestedLineSchema = z.object({
  line: z.string().min(1),
  headsign: z.string().min(1),
});
export type SuggestedLine = z.infer<typeof SuggestedLineSchema>;

// --- Błędy API ---

const STANDARD_ERROR_CODES = [
  'VALIDATION',
  'UNAUTHENTICATED',
  'BAD_CREDENTIALS',
  'FORBIDDEN',
  'BLOCKED',
  'OWN_INCIDENT',
  'NOT_FOUND',
  'EMAIL_TAKEN',
  'INCIDENT_CLOSED',
  'UNDO_EXPIRED',
  'INTERNAL',
] as const;

export const StandardErrorBodySchema = z.object({
  code: z.enum(STANDARD_ERROR_CODES),
  message: z.string().min(1),
});

export const ReportLimitErrorBodySchema = z.object({
  code: z.literal('REPORT_LIMIT'),
  message: z.string().min(1),
  retryAt: IsoDateTimeSchema,
});

export const ApiErrorBodySchema = z.discriminatedUnion('code', [
  StandardErrorBodySchema,
  ReportLimitErrorBodySchema,
]);
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export const ApiErrorResponseSchema = z.object({
  error: ApiErrorBodySchema,
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

// --- Pomocniki do query z URL ---

function queryLimitSchema(defaultLimit: number, maxLimit: number) {
  return z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.coerce.number().int().min(1).max(maxLimit).default(defaultLimit),
  );
}

const optionalQueryStringSchema = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

const optionalCategoryListQuerySchema = z.preprocess((value) => {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (Array.isArray(value)) {
    const filtered = value.filter((item) => item !== '');
    return filtered.length > 0 ? filtered : undefined;
  }
  return [value];
}, z.array(CategoryIdSchema).optional());

// --- Kontrakty endpointów /v1 ---

// GET /v1/config
export const GtfsMetaSchema = z.object({
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema,
  updatedAt: IsoDateTimeSchema,
  attribution: z.string().min(1),
});
export type GtfsMeta = z.infer<typeof GtfsMetaSchema>;

export const ConfigResponseSchema = z.object({
  serverTime: IsoDateTimeSchema,
  demoMode: z.boolean(),
  demoLocation: LatLonSchema.nullable(),
  termsVersion: z.string().min(1),
  gtfs: GtfsMetaSchema,
});
export type ConfigResponse = z.infer<typeof ConfigResponseSchema>;

// GET /v1/stops?q=&limit=10
export const StopsQuerySchema = z.object({
  q: z.string().optional().default(''),
  limit: queryLimitSchema(10, 50),
});
export type StopsQuery = z.infer<typeof StopsQuerySchema>;

export const StopsResponseSchema = z.object({
  stops: z.array(StopGroupSchema),
});
export type StopsResponse = z.infer<typeof StopsResponseSchema>;

// POST /v1/stops/nearby
export const NearbyStopsBodySchema = LatLonSchema.extend({
  radiusM: z.number().positive().max(5000).optional(),
});
export type NearbyStopsBody = z.infer<typeof NearbyStopsBodySchema>;

export const NearbyStopsResponseSchema = z.object({
  stops: z.array(NearbyStopGroupSchema),
});
export type NearbyStopsResponse = z.infer<typeof NearbyStopsResponseSchema>;

// GET /v1/stops/:groupId/departures?limit=20
export const StopDeparturesParamsSchema = z.object({
  groupId: z.string().min(1),
});
export type StopDeparturesParams = z.infer<typeof StopDeparturesParamsSchema>;

export const StopDeparturesQuerySchema = z.object({
  limit: queryLimitSchema(20, 100),
});
export type StopDeparturesQuery = z.infer<typeof StopDeparturesQuerySchema>;

export const StopDeparturesResponseSchema = z.object({
  stop: StopGroupSchema,
  departures: z.array(DepartureSchema),
});
export type StopDeparturesResponse = z.infer<typeof StopDeparturesResponseSchema>;

// GET /v1/lines
export const LinesResponseSchema = z.object({
  lines: z.array(LineSummarySchema),
});
export type LinesResponse = z.infer<typeof LinesResponseSchema>;

// POST /v1/plan
export const PlanBodySchema = z.object({
  from: PlaceInputSchema,
  to: PlaceInputSchema,
  departAt: IsoDateTimeSchema.optional(),
});
export type PlanBody = z.infer<typeof PlanBodySchema>;

export const PlanResponseSchema = z.object({
  journeys: z.array(JourneySchema).max(5),
});
export type PlanResponse = z.infer<typeof PlanResponseSchema>;

// POST /v1/plan/refresh
export const PlanRefreshJourneyInputSchema = z.object({
  id: z.string().min(1),
  rides: z.array(RideRefSchema).min(1).max(4),
});
export type PlanRefreshJourneyInput = z.infer<typeof PlanRefreshJourneyInputSchema>;

export const PlanRefreshBodySchema = z.object({
  journeys: z.array(PlanRefreshJourneyInputSchema).min(1).max(5),
});
export type PlanRefreshBody = z.infer<typeof PlanRefreshBodySchema>;

export const RefreshedRideSchema = z.object({
  ref: RideRefSchema,
  departAt: IsoDateTimeSchema,
  arriveAt: IsoDateTimeSchema,
  scheduledDepartAt: IsoDateTimeSchema,
  scheduledArriveAt: IsoDateTimeSchema,
  delayS: z.number().int().nullable(),
  realtime: z.boolean(),
  canceled: z.boolean(),
  stops: z.array(RideLegStopSchema),
});
export type RefreshedRide = z.infer<typeof RefreshedRideSchema>;

export const RefreshedJourneySchema = z.object({
  id: z.string().min(1),
  found: z.boolean(),
  rides: z.array(RefreshedRideSchema.nullable()),
  missedTransferIndex: z.number().int().min(0).nullable(),
  alerts: z.array(JourneyAlertSchema),
});
export type RefreshedJourney = z.infer<typeof RefreshedJourneySchema>;

export const PlanRefreshResponseSchema = z.object({
  journeys: z.array(RefreshedJourneySchema),
});
export type PlanRefreshResponse = z.infer<typeof PlanRefreshResponseSchema>;

// POST /v1/report-suggestions
export const ReportSuggestionsBodySchema = LatLonSchema;
export type ReportSuggestionsBody = z.infer<typeof ReportSuggestionsBodySchema>;

export const ReportSuggestionsResponseSchema = z.object({
  stop: StopGroupSchema.nullable(),
  lines: z.array(SuggestedLineSchema),
  suggestedLine: z.string().min(1).nullable(),
});
export type ReportSuggestionsResponse = z.infer<typeof ReportSuggestionsResponseSchema>;

// GET /v1/incidents?category=&line=
export const IncidentsQuerySchema = z.object({
  category: optionalCategoryListQuerySchema,
  line: optionalQueryStringSchema,
});
export type IncidentsQuery = z.infer<typeof IncidentsQuerySchema>;

export const IncidentsResponseSchema = z.object({
  incidents: z.array(IncidentSchema),
});
export type IncidentsResponse = z.infer<typeof IncidentsResponseSchema>;

// GET /v1/incidents/:id, DELETE /v1/incidents/:id, DELETE /v1/admin/incidents/:id
export const IncidentParamsSchema = z.object({
  id: z.string().min(1),
});
export type IncidentParams = z.infer<typeof IncidentParamsSchema>;

export const IncidentResponseSchema = IncidentSchema;
export type IncidentResponse = z.infer<typeof IncidentResponseSchema>;

// POST /v1/incidents
export const CreateIncidentBodySchema = z.object({
  category: CategoryIdSchema,
  stopGroupId: z.string().min(1),
  line: z.string().min(1).nullable(),
});
export type CreateIncidentBody = z.infer<typeof CreateIncidentBodySchema>;

export const CreateIncidentResponseSchema = IncidentSchema;
export type CreateIncidentResponse = z.infer<typeof CreateIncidentResponseSchema>;

// POST /v1/incidents/:id/votes
export const VoteIncidentBodySchema = z.object({
  value: VoteValueSchema,
});
export type VoteIncidentBody = z.infer<typeof VoteIncidentBodySchema>;

export const VoteIncidentResponseSchema = IncidentSchema;
export type VoteIncidentResponse = z.infer<typeof VoteIncidentResponseSchema>;

// POST /v1/auth/register
export const RegisterBodySchema = z.object({
  email: z.email(),
  password: z.string().min(8).max(128),
  acceptTerms: z.literal(true),
  termsVersion: z.string().min(1),
});
export type RegisterBody = z.infer<typeof RegisterBodySchema>;

export const AuthResponseSchema = z.object({
  token: z.string().min(1),
  user: UserSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const RegisterResponseSchema = AuthResponseSchema;
export type RegisterResponse = z.infer<typeof RegisterResponseSchema>;

// POST /v1/auth/login
export const LoginBodySchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

export const LoginResponseSchema = AuthResponseSchema;
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

// GET /v1/auth/me
export const MeResponseSchema = z.object({
  user: UserSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

// GET /v1/admin/incidents?status=
export const AdminIncidentsQuerySchema = z.object({
  status: z.preprocess(
    (value) => (value === '' ? undefined : value),
    IncidentStatusSchema.optional(),
  ),
});
export type AdminIncidentsQuery = z.infer<typeof AdminIncidentsQuerySchema>;

export const AdminIncidentsResponseSchema = z.object({
  incidents: z.array(AdminIncidentSchema),
});
export type AdminIncidentsResponse = z.infer<typeof AdminIncidentsResponseSchema>;

// POST /v1/admin/users/:id/block & /unblock
export const AdminUserParamsSchema = z.object({
  id: z.string().min(1),
});
export type AdminUserParams = z.infer<typeof AdminUserParamsSchema>;

export const AdminUserActionResponseSchema = z.object({
  user: UserSchema,
});
export type AdminUserActionResponse = z.infer<typeof AdminUserActionResponseSchema>;

import type {
  ConfigResponse,
  CreateIncidentBody,
  CreateIncidentResponse,
  IncidentResponse,
  IncidentsQuery,
  IncidentsResponse,
  LinesResponse,
  LoginBody,
  LoginResponse,
  MeResponse,
  NearbyStopsBody,
  NearbyStopsResponse,
  PlanBody,
  PlanRefreshBody,
  PlanRefreshResponse,
  PlanResponse,
  RegisterBody,
  RegisterResponse,
  ReportSuggestionsBody,
  ReportSuggestionsResponse,
  StopDeparturesQuery,
  StopDeparturesResponse,
  StopsQuery,
  StopsResponse,
  VoteIncidentBody,
  VoteIncidentResponse,
} from '@kanaralert/shared';

export type TokenProvider = () => string | null | Promise<string | null>;

export type UnauthorizedHandler = (rejectedToken: string) => void | Promise<void>;

export interface ApiClient {
  getConfig(): Promise<ConfigResponse>;
  getStops(query?: Partial<StopsQuery>): Promise<StopsResponse>;
  getNearbyStops(body: NearbyStopsBody): Promise<NearbyStopsResponse>;
  getStopDepartures(
    groupId: string,
    query?: Partial<StopDeparturesQuery>,
  ): Promise<StopDeparturesResponse>;
  getLines(): Promise<LinesResponse>;
  planJourney(body: PlanBody): Promise<PlanResponse>;
  refreshPlan(body: PlanRefreshBody): Promise<PlanRefreshResponse>;
  getReportSuggestions(body: ReportSuggestionsBody): Promise<ReportSuggestionsResponse>;
  getIncidents(query?: IncidentsQuery): Promise<IncidentsResponse>;
  getIncident(id: string): Promise<IncidentResponse>;
  createIncident(body: CreateIncidentBody): Promise<CreateIncidentResponse>;
  deleteIncident(id: string): Promise<void>;
  voteIncident(id: string, body: VoteIncidentBody): Promise<VoteIncidentResponse>;
  register(body: RegisterBody): Promise<RegisterResponse>;
  login(body: LoginBody): Promise<LoginResponse>;
  getMe(): Promise<MeResponse>;
}

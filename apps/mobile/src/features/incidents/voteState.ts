import type { VoteValue } from '@kanaralert/shared';

export type IncidentVoteState = {
  submittingById: Readonly<Record<string, VoteValue>>;
  errorById: Readonly<Record<string, string>>;
};

export const INITIAL_INCIDENT_VOTE_STATE: IncidentVoteState = {
  submittingById: {},
  errorById: {},
};

export function markVoteSubmitting(
  state: IncidentVoteState,
  incidentId: string,
  value: VoteValue,
): IncidentVoteState {
  const nextErrors = { ...state.errorById };
  delete nextErrors[incidentId];

  return {
    submittingById: {
      ...state.submittingById,
      [incidentId]: value,
    },
    errorById: nextErrors,
  };
}

export function markVoteFinished(
  state: IncidentVoteState,
  incidentId: string,
  errorMessage: string | null,
): IncidentVoteState {
  const nextSubmitting = { ...state.submittingById };
  delete nextSubmitting[incidentId];

  const nextErrors = { ...state.errorById };
  if (errorMessage) {
    nextErrors[incidentId] = errorMessage;
  } else {
    delete nextErrors[incidentId];
  }

  return {
    submittingById: nextSubmitting,
    errorById: nextErrors,
  };
}

export function clearIncidentVoteError(
  state: IncidentVoteState,
  incidentId: string,
): IncidentVoteState {
  if (!(incidentId in state.errorById)) {
    return state;
  }
  const nextErrors = { ...state.errorById };
  delete nextErrors[incidentId];
  return {
    ...state,
    errorById: nextErrors,
  };
}

export function getSubmittingVoteForIncident(
  state: IncidentVoteState,
  incidentId: string | null,
): VoteValue | null {
  if (!incidentId) {
    return null;
  }
  return state.submittingById[incidentId] ?? null;
}

export function getVoteErrorForIncident(
  state: IncidentVoteState,
  incidentId: string | null,
): string | null {
  if (!incidentId) {
    return null;
  }
  return state.errorById[incidentId] ?? null;
}

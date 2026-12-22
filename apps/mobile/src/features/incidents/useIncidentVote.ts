import { useCallback, useRef, useState } from 'react';
import { MOBILE_TEXTS, type Incident, type VoteValue } from '@kanaralert/shared';
import { getUserErrorMessage, isApiClientError, useApi } from '../../api';
import { useAuth } from '../auth';
import {
  clearIncidentVoteError,
  getSubmittingVoteForIncident,
  getVoteErrorForIncident,
  INITIAL_INCIDENT_VOTE_STATE,
  markVoteFinished,
  markVoteSubmitting,
  type IncidentVoteState,
} from './voteState';

export type UseIncidentVoteOptions = {
  selectedIncidentId: string | null;
  onVoteApplied: (updated: Incident) => void;
  onIncidentClosed: (incidentId: string) => Promise<void>;
};

export type UseIncidentVoteResult = {
  submittingVote: VoteValue | null;
  voteError: string | null;
  clearVoteError: () => void;
  submitVote: (incident: Incident, value: VoteValue) => Promise<void>;
};

export function useIncidentVote({
  selectedIncidentId,
  onVoteApplied,
  onIncidentClosed,
}: UseIncidentVoteOptions): UseIncidentVoteResult {
  const { client } = useApi();
  const { requireAuth } = useAuth();

  const [voteState, setVoteState] = useState<IncidentVoteState>(INITIAL_INCIDENT_VOTE_STATE);
  const inFlightIdsRef = useRef(new Set<string>());

  const clearVoteError = useCallback(() => {
    if (!selectedIncidentId) {
      return;
    }
    setVoteState((prev) => clearIncidentVoteError(prev, selectedIncidentId));
  }, [selectedIncidentId]);

  const submitVote = useCallback(
    async (incident: Incident, value: VoteValue) => {
      const targetId = incident.id;

      // Blokada podwójnego dotknięcia per zgłoszenie od pierwszego kliknięcia
      if (inFlightIdsRef.current.has(targetId)) {
        return;
      }

      // Powtórzenie tego samego głosu nic nie zmienia (sekcja 5 / T11)
      if (incident.myVote === value) {
        return;
      }

      inFlightIdsRef.current.add(targetId);
      setVoteState((prev) => markVoteSubmitting(prev, targetId, value));

      const label =
        value === 'confirm'
          ? MOBILE_TEXTS.map.confirmActionLabel
          : MOBILE_TEXTS.map.rejectActionLabel;

      let capturedError: string | null = null;

      try {
        const result = await requireAuth({
          key: `vote:${targetId}`,
          label,
          run: async () => {
            const updated = await client.voteIncident(targetId, { value });
            onVoteApplied(updated);
          },
          onSuccess: () => {
            setVoteState((prev) => markVoteFinished(prev, targetId, null));
          },
          onError: (error) => {
            capturedError = getUserErrorMessage(error);
            setVoteState((prev) => markVoteFinished(prev, targetId, capturedError));
            if (isApiClientError(error) && error.code === 'INCIDENT_CLOSED') {
              void onIncidentClosed(targetId);
            }
          },
        });

        // Dla gościa (`redirected`) zdejmujemy spinner, a po powrocie z logowania `onSuccess`/`onError` zaktualizuje stan
        if (result === 'redirected' || result === 'ignored_duplicate') {
          setVoteState((prev) => markVoteFinished(prev, targetId, null));
        }
      } finally {
        inFlightIdsRef.current.delete(targetId);
        setVoteState((prev) =>
          targetId in prev.submittingById ? markVoteFinished(prev, targetId, capturedError) : prev,
        );
      }
    },
    [client, requireAuth, onVoteApplied, onIncidentClosed],
  );

  return {
    submittingVote: getSubmittingVoteForIncident(voteState, selectedIncidentId),
    voteError: getVoteErrorForIncident(voteState, selectedIncidentId),
    clearVoteError,
    submitVote,
  };
}

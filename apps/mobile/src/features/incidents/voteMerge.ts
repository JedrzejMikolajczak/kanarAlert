import type { Incident } from '@kanaralert/shared';

export type VoteOverlayEntry = {
  incident: Incident;
  voteSeq: number;
};

export type VoteOverlayMap = Readonly<Record<string, VoteOverlayEntry>>;

/**
 * Śledzi kolejność zapytań pollingowych oraz zakończonych mutacji głosu.
 * Dzięki temu odpowiedź z trwającego pollingu (który wystartował przed głosem)
 * nigdy nie cofnie na chwilę liczników, `myVote`, `expiresAt` ani statusu.
 */
export type VoteSyncTracker = {
  beginFetch: () => number;
  recordVote: (incident: Incident) => number;
  mergeList: (incidents: readonly Incident[], fetchStartSeq: number) => Incident[];
  mergeDetail: (incident: Incident, fetchStartSeq: number) => Incident;
  getOverlay: (incidentId: string) => VoteOverlayEntry | undefined;
  clear: () => void;
};

export function mergeIncidentListWithOverlays(
  incidents: readonly Incident[],
  overlays: VoteOverlayMap,
  fetchStartSeq: number,
): Incident[] {
  const result: Incident[] = [];

  for (const incident of incidents) {
    const overlay = overlays[incident.id];
    if (overlay && overlay.voteSeq > fetchStartSeq) {
      if (overlay.incident.status === 'active') {
        result.push(overlay.incident);
      }
      // Jeśli głos zamknął zgłoszenie (np. status === 'rejected'), nie przywracamy go na listę aktywnych.
      continue;
    }
    result.push(incident);
  }

  return result;
}

export function mergeIncidentDetailWithOverlay(
  incident: Incident,
  overlay: VoteOverlayEntry | undefined,
  fetchStartSeq: number,
): Incident {
  if (overlay && overlay.voteSeq > fetchStartSeq) {
    return overlay.incident;
  }
  return incident;
}

export function createVoteSyncTracker(): VoteSyncTracker {
  let seq = 0;
  let overlays: Record<string, VoteOverlayEntry> = {};

  function pruneOlderThan(fetchStartSeq: number): void {
    for (const [id, entry] of Object.entries(overlays)) {
      if (entry.voteSeq < fetchStartSeq) {
        delete overlays[id];
      }
    }
  }

  return {
    beginFetch: () => {
      seq += 1;
      return seq;
    },

    recordVote: (incident: Incident) => {
      seq += 1;
      overlays[incident.id] = {
        incident,
        voteSeq: seq,
      };
      return seq;
    },

    mergeList: (incidents: readonly Incident[], fetchStartSeq: number) => {
      const merged = mergeIncidentListWithOverlays(incidents, overlays, fetchStartSeq);
      pruneOlderThan(fetchStartSeq);
      return merged;
    },

    mergeDetail: (incident: Incident, fetchStartSeq: number) => {
      const entry = overlays[incident.id];
      const merged = mergeIncidentDetailWithOverlay(incident, entry, fetchStartSeq);
      if (entry && entry.voteSeq < fetchStartSeq) {
        delete overlays[incident.id];
      }
      return merged;
    },

    getOverlay: (incidentId: string) => overlays[incidentId],

    clear: () => {
      overlays = {};
    },
  };
}

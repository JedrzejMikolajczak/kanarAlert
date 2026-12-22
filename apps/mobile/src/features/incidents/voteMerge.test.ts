import { mockIncidents, type Incident } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { createVoteSyncTracker } from './voteMerge';

describe('createVoteSyncTracker', () => {
  it('nie pozwala trwającemu pollingowi cofnąć liczników ani myVote po oddaniu głosu', () => {
    const tracker = createVoteSyncTracker();
    const base = mockIncidents.incidents[0]!; // confirms: 3, myVote: null

    // 1. Startuje polling (przed głosem)
    const stalePollSeq = tracker.beginFetch();

    // 2. W trakcie pollingu użytkownik głosuje i dostaje odpowiedź z serwera
    const votedIncident: Incident = {
      ...base,
      confirms: 4,
      myVote: 'confirm',
      expiresAt: '2026-12-16T15:50:00+01:00',
    };
    tracker.recordVote(votedIncident);

    // 3. Wraca stary polling ze starymi licznikami
    const mergedAfterStale = tracker.mergeList([base, mockIncidents.incidents[1]!], stalePollSeq);
    expect(mergedAfterStale[0]).toEqual(votedIncident);

    // 4. Kolejny polling wystartował już PO głosie i przyniósł nowszy stan (np. ktoś inny też potwierdził)
    const freshPollSeq = tracker.beginFetch();
    const newerFromServer: Incident = {
      ...votedIncident,
      confirms: 5,
    };
    const mergedAfterFresh = tracker.mergeList([newerFromServer], freshPollSeq);
    expect(mergedAfterFresh[0]).toEqual(newerFromServer);
    expect(tracker.getOverlay(base.id)).toBeUndefined();
  });

  it('nie przywraca na listę aktywnych zgłoszenia odrzuconego głosem podczas spóźnionego pollingu', () => {
    const tracker = createVoteSyncTracker();
    const target = mockIncidents.incidents[3]!; // confirms: 1, rejects: 2

    const stalePollSeq = tracker.beginFetch();

    const rejectedIncident: Incident = {
      ...target,
      rejects: 3,
      myVote: 'reject',
      status: 'rejected',
    };
    tracker.recordVote(rejectedIncident);

    // Stary polling jeszcze zwraca target jako active
    const mergedList = tracker.mergeList([mockIncidents.incidents[0]!, target], stalePollSeq);
    expect(mergedList.map((item) => item.id)).toEqual([mockIncidents.incidents[0]!.id]);

    // Karta szczegółów nadal widzi status rejected mimo starego zapytania szczegółów
    const mergedDetail = tracker.mergeDetail(target, stalePollSeq);
    expect(mergedDetail.status).toBe('rejected');
    expect(mergedDetail.rejects).toBe(3);
  });
});

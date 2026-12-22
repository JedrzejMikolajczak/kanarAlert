import { describe, expect, it } from 'vitest';
import {
  clearIncidentVoteError,
  getSubmittingVoteForIncident,
  getVoteErrorForIncident,
  INITIAL_INCIDENT_VOTE_STATE,
  markVoteFinished,
  markVoteSubmitting,
} from './voteState';

describe('voteState (izolacja stanu i błędów per incidentId)', () => {
  it('nie przenosi spinnera ani błędu głosu ze zgłoszenia A na kartę zgłoszenia B', () => {
    let state = INITIAL_INCIDENT_VOTE_STATE;

    // 1. Użytkownik głosuje na A przy wolnej sieci
    state = markVoteSubmitting(state, 'inc-A', 'confirm');
    expect(getSubmittingVoteForIncident(state, 'inc-A')).toBe('confirm');
    expect(getSubmittingVoteForIncident(state, 'inc-B')).toBeNull();

    // 2. Przed odpowiedzią przełącza kartę na B — na B nie ma spinnera ani błędu
    expect(getVoteErrorForIncident(state, 'inc-B')).toBeNull();

    // 3. A zwraca błąd — błąd jest przypisany wyłącznie do A, karta B nadal czysta
    state = markVoteFinished(state, 'inc-A', 'To zgłoszenie nie jest już aktywne.');
    expect(getSubmittingVoteForIncident(state, 'inc-A')).toBeNull();
    expect(getVoteErrorForIncident(state, 'inc-A')).toBe('To zgłoszenie nie jest już aktywne.');
    expect(getVoteErrorForIncident(state, 'inc-B')).toBeNull();

    // 4. Czyszczenie błędu na A
    state = clearIncidentVoteError(state, 'inc-A');
    expect(getVoteErrorForIncident(state, 'inc-A')).toBeNull();
  });
});

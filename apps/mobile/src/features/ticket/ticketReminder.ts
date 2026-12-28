import { TICKET_REMINDER, type CategoryId, type Incident } from '@kanaralert/shared';

export type TicketReminderVariant = 'light' | 'dark';

export type TicketReminderPlacement = 'journey_start' | 'report_confirmed' | 'incident_detail';

export const TICKET_REMINDER_TEXT = TICKET_REMINDER;

export function shouldShowTicketReminderForCategory(
  category: CategoryId | null | undefined,
): boolean {
  return category === 'ticket_control';
}

export function shouldShowTicketReminderForIncident(
  incident: Pick<Incident, 'category'> | null | undefined,
): boolean {
  return shouldShowTicketReminderForCategory(incident?.category);
}

export function shouldShowTicketReminderForJourney(started: boolean): boolean {
  return started;
}

export function getTicketReminderText(placement: TicketReminderPlacement): string {
  switch (placement) {
    case 'journey_start':
    case 'report_confirmed':
    case 'incident_detail':
      return TICKET_REMINDER;
  }
}

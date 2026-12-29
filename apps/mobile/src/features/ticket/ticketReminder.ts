import { TICKET_REMINDER, type CategoryId, type Incident } from '@kanaralert/shared';

export type TicketReminderVariant = 'light' | 'dark';

export type TicketReminderPlacement =
  | 'journey_start'
  | 'map_journey_start'
  | 'report_confirmed'
  | 'incident_detail'
  | 'incidents_list'
  | 'stop_incidents_sheet';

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

export function shouldShowTicketReminderForIncidents(
  incidents: readonly Pick<Incident, 'category'>[] | null | undefined,
): boolean {
  if (!incidents || incidents.length === 0) {
    return false;
  }
  return incidents.some((item) => shouldShowTicketReminderForIncident(item));
}

export function shouldShowTicketReminderForJourney(started: boolean): boolean {
  return started;
}

export function getTicketReminderText(placement: TicketReminderPlacement): string {
  switch (placement) {
    case 'journey_start':
    case 'map_journey_start':
    case 'report_confirmed':
    case 'incident_detail':
    case 'incidents_list':
    case 'stop_incidents_sheet':
      return TICKET_REMINDER;
  }
}

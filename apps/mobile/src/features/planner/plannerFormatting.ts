import { MOBILE_TEXTS, type Journey, type RideLeg } from '@kanaralert/shared';
import {
  formatDisruptionMessage,
  formatJourneyAlertShort,
  getJourneyTimingSummary,
  sortJourneyAlertsForDisplay,
  type JourneyTransferDisruption,
} from './journeyRefresh';
import { computeDisplayedDurationS, formatWarsawTimeHHMM, getWarsawDayDiff } from './plannerTime';

export function isWalkOnlyJourney(journey: Journey): boolean {
  return journey.legs.length > 0 && journey.legs.every((leg) => leg.kind === 'walk');
}

export function getJourneyRideLegs(journey: Journey): RideLeg[] {
  return journey.legs.filter((leg): leg is RideLeg => leg.kind === 'ride');
}

function polishPlural(count: number, singular: string, paucal: string, plural: string): string {
  const abs = Math.abs(count);
  if (abs === 1) {
    return `${count} ${singular}`;
  }
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) {
    return `${count} ${paucal}`;
  }
  return `${count} ${plural}`;
}

export function formatTransfers(count: number, isWalkOnly = false): string {
  if (isWalkOnly) {
    return MOBILE_TEXTS.planner.card.walkOnly;
  }
  if (count <= 0) {
    return MOBILE_TEXTS.planner.card.direct;
  }
  return polishPlural(count, 'przesiadka', 'przesiadki', 'przesiadek');
}

export function formatDuration(durationS: number): string {
  const totalMinutes = Math.round(Math.max(0, durationS) / 60);
  if (totalMinutes < 1) {
    return '< 1 min';
  }
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) {
    return `${hours} godz.`;
  }
  return `${hours} godz. ${minutes} min`;
}

export function formatDurationSpoken(durationS: number): string {
  const totalMinutes = Math.round(Math.max(0, durationS) / 60);
  if (totalMinutes < 1) {
    return 'poniżej 1 minuty';
  }
  if (totalMinutes < 60) {
    return polishPlural(totalMinutes, 'minuta', 'minuty', 'minut');
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const hoursPart = polishPlural(hours, 'godzina', 'godziny', 'godzin');
  if (minutes === 0) {
    return hoursPart;
  }
  return `${hoursPart} ${polishPlural(minutes, 'minuta', 'minuty', 'minut')}`;
}

export function formatDistance(distanceM: number): string {
  const rounded = Math.round(Math.max(0, distanceM));
  if (rounded >= 1000) {
    const km = (rounded / 1000).toFixed(1).replace('.', ',');
    return `${km} km`;
  }
  return `${rounded} m`;
}

export function formatDistanceSpoken(distanceM: number): string {
  const rounded = Math.round(Math.max(0, distanceM));
  if (rounded >= 1000) {
    const km = (rounded / 1000).toFixed(1).replace('.', ',');
    return `${km} kilometra`;
  }
  return polishPlural(rounded, 'metr', 'metry', 'metrów');
}

export function formatStopsCount(count: number): string {
  return polishPlural(count, 'przystanek', 'przystanki', 'przystanków');
}

/**
 * Buduje jedno zwięzłe zdanie po polsku dla czytnika ekranu (VoiceOver / TalkBack)
 * opisujące całą kartę połączenia (wraz ze statusem „Odjechało”, jeśli dotyczy).
 */
export function formatJourneyAccessibilityLabel(
  journey: Journey,
  options?: {
    readonly departed?: boolean;
    readonly demoMode?: boolean;
    readonly disruption?: JourneyTransferDisruption | null;
  },
): string {
  const departTime = formatWarsawTimeHHMM(journey.departAt);
  const arriveTime = formatWarsawTimeHHMM(journey.arriveAt);
  const dayDiff = getWarsawDayDiff(journey.departAt, journey.arriveAt);
  const arriveSuffix = dayDiff > 0 ? ' następnego dnia' : '';
  const displayedDurationS =
    computeDisplayedDurationS(journey.departAt, journey.arriveAt) ?? journey.durationS;
  const durationText = formatDurationSpoken(displayedDurationS);
  const walkOnly = isWalkOnlyJourney(journey);
  const isDeparted = Boolean(options?.departed) && !walkOnly;
  const departedPrefix = isDeparted ? `${MOBILE_TEXTS.planner.card.departedBadge}. ` : '';

  if (walkOnly) {
    const walkText = formatDistanceSpoken(journey.walkM);
    return `Trasa piesza: wyjście ${departTime}, przyjście ${arriveTime}${arriveSuffix}, czas ${durationText}, dystans ${walkText}.`;
  }

  const rideLegs = getJourneyRideLegs(journey);
  const lines = rideLegs.map((leg) => leg.line);
  const linesText =
    lines.length === 1 ? `linia ${lines[0]}` : lines.length > 1 ? `linie ${lines.join(', ')}` : '';

  const transfersText =
    journey.transfers === 0 ? 'bezpośrednio' : formatTransfers(journey.transfers, false);

  const parts = [
    `Połączenie: odjazd ${departTime}`,
    `przyjazd ${arriveTime}${arriveSuffix}`,
    `czas przejazdu ${durationText}`,
    transfersText,
  ];

  if (linesText) {
    parts.push(linesText);
  }
  if (journey.walkM > 0) {
    parts.push(`dojście ${formatDistanceSpoken(journey.walkM)}`);
  }

  if (options?.demoMode !== undefined) {
    const summary = getJourneyTimingSummary(journey, options.demoMode);
    if (summary.combinedDelayLabel) {
      parts.push(
        `opóźnienie ${summary.combinedDelayLabel}, ${MOBILE_TEXTS.planner.live.scheduledTimePrefix.toLowerCase()} ${summary.scheduledDepartHHMM} do ${summary.scheduledArriveHHMM}`,
      );
    } else if (summary.isOnTime) {
      parts.push(MOBILE_TEXTS.departures.onTime);
    }
    if (summary.sourceLongLabel) {
      parts.push(summary.sourceLongLabel);
    }
    const sortedAlerts = sortJourneyAlertsForDisplay(journey.alerts);
    if (sortedAlerts.length > 0) {
      parts.push(formatJourneyAlertShort(sortedAlerts[0]!, sortedAlerts.length - 1));
    }
    if (options.disruption) {
      parts.push(formatDisruptionMessage(options.disruption));
    }
  }

  return `${departedPrefix}${parts.join(', ')}.`;
}

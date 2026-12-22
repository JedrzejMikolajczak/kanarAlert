import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES_BY_ID, MOBILE_TEXTS, type CategoryId, type Incident } from '@kanaralert/shared';

export const CATEGORY_ICON_NAMES: Readonly<Record<CategoryId, keyof typeof Ionicons.glyphMap>> = {
  ticket_control: 'ticket-outline',
  breakdown: 'warning-outline',
  delay_detour: 'time-outline',
  crowding: 'people-outline',
  vehicle_fault: 'build-outline',
  danger: 'shield-outline',
};

export function getCategoryIconName(categoryId: CategoryId): keyof typeof Ionicons.glyphMap {
  return CATEGORY_ICON_NAMES[categoryId];
}

/**
 * Neutralny opis zgłoszenia zgodny z sekcją 3 backlogu:
 * np. „Kontrola biletów – linia 5, Rondo Kaponiera” albo „Niebezpieczna sytuacja – Poznań Główny”.
 */
export function formatIncidentTitle(
  incident: Pick<Incident, 'category' | 'line' | 'stopName'>,
): string {
  const label = CATEGORIES_BY_ID[incident.category].label;
  if (incident.line) {
    return `${label} – ${MOBILE_TEXTS.map.detailLinePrefix} ${incident.line}, ${incident.stopName}`;
  }
  return `${label} – ${incident.stopName}`;
}

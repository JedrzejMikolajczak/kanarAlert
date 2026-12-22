export const CATEGORY_IDS = [
  'ticket_control',
  'breakdown',
  'delay_detour',
  'crowding',
  'vehicle_fault',
  'danger',
] as const;

export const INCIDENT_STATUSES = ['active', 'expired', 'rejected', 'removed', 'withdrawn'] as const;

type CategoryIdValue = (typeof CATEGORY_IDS)[number];

export type CategoryDefinition = {
  readonly id: CategoryIdValue;
  readonly label: string;
  readonly ttlS: number;
  readonly color: string;
  readonly icon: string;
};

export const CATEGORIES: readonly CategoryDefinition[] = [
  {
    id: 'ticket_control',
    label: 'Kontrola biletów',
    ttlS: 20 * 60,
    color: '#7C3AED',
    icon: 'ticket',
  },
  {
    id: 'breakdown',
    label: 'Awaria / wypadek',
    ttlS: 60 * 60,
    color: '#DC2626',
    icon: 'alert-triangle',
  },
  {
    id: 'delay_detour',
    label: 'Opóźnienie / objazd',
    ttlS: 45 * 60,
    color: '#EA580C',
    icon: 'clock',
  },
  {
    id: 'crowding',
    label: 'Tłok',
    ttlS: 15 * 60,
    color: '#CA8A04',
    icon: 'users',
  },
  {
    id: 'vehicle_fault',
    label: 'Usterka w pojeździe',
    ttlS: 60 * 60,
    color: '#475569',
    icon: 'wrench',
  },
  {
    id: 'danger',
    label: 'Niebezpieczna sytuacja',
    ttlS: 30 * 60,
    color: '#BE123C',
    icon: 'shield-alert',
  },
] as const;

export const CATEGORIES_BY_ID: Readonly<Record<CategoryIdValue, CategoryDefinition>> = {
  ticket_control: CATEGORIES[0]!,
  breakdown: CATEGORIES[1]!,
  delay_detour: CATEGORIES[2]!,
  crowding: CATEGORIES[3]!,
  vehicle_fault: CATEGORIES[4]!,
  danger: CATEGORIES[5]!,
};

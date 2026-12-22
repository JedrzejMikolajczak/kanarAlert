export const colors = {
  background: '#FFFFFF',
  surface: '#F8FAFC',
  surfaceMuted: '#F1F5F9',
  border: '#CBD5E1',
  borderSubtle: '#E2E8F0',

  textPrimary: '#0F172A',
  textSecondary: '#475569',
  textMuted: '#64748B',
  textOnPrimary: '#FFFFFF',
  textOnDark: '#FFFFFF',

  primary: '#1D4ED8',
  primaryPressed: '#1E40AF',
  primarySoft: '#EFF6FF',

  danger: '#B91C1C',
  dangerSoft: '#FEF2F2',
  dangerBorder: '#FECACA',

  warning: '#92400E',
  warningSoft: '#FEF3C7',
  warningBorder: '#FDE68A',

  success: '#15803D',
  successSoft: '#F0FDF4',
  successBorder: '#BBF7D0',

  offlineBg: '#1E293B',
  offlineText: '#FFFFFF',

  tabActive: '#1D4ED8',
  tabInactive: '#475569',
} as const;

export type ThemeColors = typeof colors;

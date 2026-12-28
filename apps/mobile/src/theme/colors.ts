export const colors = {
  background: '#FFFFFF',
  surface: '#F6F7F8',
  surfaceMuted: '#ECEDEF',
  border: '#CFD3D8',
  borderSubtle: '#E6E8EB',
  borderStrong: '#9BA1A8',

  textPrimary: '#17191C',
  textSecondary: '#4F545C',
  textMuted: '#686E77',
  textOnPrimary: '#FFFFFF',
  textOnDark: '#FFFFFF',

  primary: '#17191C',
  primaryPressed: '#2E3238',
  primarySoft: '#ECEDEF',

  accent: '#FFC21A',
  accentPressed: '#E6AC00',
  textOnAccent: '#17191C',

  danger: '#B91C1C',
  dangerSoft: '#FEF2F2',
  dangerBorder: '#F5C2C2',

  warning: '#8A4B00',
  warningSoft: '#FEF6E4',
  warningBorder: '#F2D399',

  success: '#157347',
  successSoft: '#EDF7F1',
  successBorder: '#B7DFC8',

  offlineBg: '#17191C',
  offlineText: '#FFFFFF',

  tabActive: '#17191C',
  tabInactive: '#686E77',
} as const;

export type ThemeColors = typeof colors;

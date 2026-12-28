export const MIN_TOUCH_TARGET = 48;

export const SCREEN_PADDING = 16;

export const REPORT_FAB_HEIGHT = MIN_TOUCH_TARGET + 4;
export const REPORT_FAB_BOTTOM_OFFSET = 12;
export const REPORT_FAB_CLEARANCE = REPORT_FAB_HEIGHT + REPORT_FAB_BOTTOM_OFFSET + 24;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  sm: 6,
  md: 10,
  lg: 14,
  full: 9999,
} as const;

export const elevation = {
  fab: {
    shadowColor: '#17191C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 5,
  },
} as const;

export const typography = {
  timeDisplay: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
    letterSpacing: -0.3,
  },
  timeRegular: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  timeCaption: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500' as const,
    fontVariant: ['tabular-nums' as const],
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700' as const,
    letterSpacing: -0.3,
  },
  heading: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700' as const,
  },
  subheading: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600' as const,
  },
  body: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '400' as const,
  },
  bodyBold: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600' as const,
  },
  caption: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400' as const,
  },
  label: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600' as const,
  },
} as const;

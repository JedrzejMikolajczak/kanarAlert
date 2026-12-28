import { colors } from './colors';
import {
  elevation,
  MIN_TOUCH_TARGET,
  radii,
  REPORT_FAB_BOTTOM_OFFSET,
  REPORT_FAB_CLEARANCE,
  REPORT_FAB_HEIGHT,
  SCREEN_PADDING,
  spacing,
  typography,
} from './tokens';

export {
  colors,
  elevation,
  MIN_TOUCH_TARGET,
  radii,
  REPORT_FAB_BOTTOM_OFFSET,
  REPORT_FAB_CLEARANCE,
  REPORT_FAB_HEIGHT,
  SCREEN_PADDING,
  spacing,
  typography,
};
export type { ThemeColors } from './colors';

export const theme = {
  colors,
  elevation,
  spacing,
  radii,
  typography,
  minTouchTarget: MIN_TOUCH_TARGET,
  screenPadding: SCREEN_PADDING,
  reportFabClearance: REPORT_FAB_CLEARANCE,
} as const;

export type AppTheme = typeof theme;

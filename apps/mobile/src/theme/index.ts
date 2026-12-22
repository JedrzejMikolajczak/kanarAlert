import { colors } from './colors';
import { MIN_TOUCH_TARGET, radii, spacing, typography } from './tokens';

export { colors, MIN_TOUCH_TARGET, radii, spacing, typography };
export type { ThemeColors } from './colors';

export const theme = {
  colors,
  spacing,
  radii,
  typography,
  minTouchTarget: MIN_TOUCH_TARGET,
} as const;

export type AppTheme = typeof theme;

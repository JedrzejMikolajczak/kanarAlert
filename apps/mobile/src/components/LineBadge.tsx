import type { TransportMode } from '@kanaralert/shared';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { radii, spacing } from '../theme';
import { resolveLineBadgeColors } from './lineBadgeColor';

export type LineBadgeSize = 'sm' | 'md' | 'lg';

export type LineBadgeProps = {
  line: string;
  color?: string | null;
  mode?: TransportMode;
  size?: LineBadgeSize;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

const SIZE_STYLES: Readonly<
  Record<
    LineBadgeSize,
    {
      minWidth: number;
      minHeight: number;
      paddingHorizontal: number;
      paddingVertical: number;
      fontSize: number;
      lineHeight: number;
    }
  >
> = {
  sm: {
    minWidth: 32,
    minHeight: 24,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 2,
    fontSize: 12,
    lineHeight: 16,
  },
  md: {
    minWidth: 42,
    minHeight: 30,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    fontSize: 14,
    lineHeight: 18,
  },
  lg: {
    minWidth: 52,
    minHeight: 36,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 1,
    fontSize: 16,
    lineHeight: 20,
  },
};

/**
 * Wspólna plakietka linii ZTM Poznań (używana w Odjazdach, Planerze i Zgłoszeniach).
 * Dobiera kolor tekstu według kontrastu WCAG AA i dodaje obramowanie dla białych/jasnych linii.
 */
export function LineBadge({
  line,
  color,
  mode,
  size = 'md',
  accessibilityLabel,
  style,
}: LineBadgeProps) {
  const palette = resolveLineBadgeColors(color, mode);
  const metrics = SIZE_STYLES[size];

  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.badge,
        {
          minWidth: metrics.minWidth,
          minHeight: metrics.minHeight,
          paddingHorizontal: metrics.paddingHorizontal,
          paddingVertical: metrics.paddingVertical,
          backgroundColor: palette.backgroundColor,
          borderColor: palette.borderColor,
          borderWidth: palette.needsBorder ? 1 : 0,
        },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.label,
          {
            color: palette.textColor,
            fontSize: metrics.fontSize,
            lineHeight: metrics.lineHeight,
          },
        ]}
      >
        {line}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  label: {
    fontWeight: '700',
    textAlign: 'center',
  },
});

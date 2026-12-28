import type { PropsWithChildren } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { useServerConnection } from '../api';
import { colors } from '../theme';

type ScreenContainerProps = PropsWithChildren<{
  edges?: readonly Edge[];
  style?: StyleProp<ViewStyle>;
}>;

export function ScreenContainer({
  children,
  edges = ['top', 'left', 'right'],
  style,
}: ScreenContainerProps) {
  const { isOffline } = useServerConnection();
  const effectiveEdges = isOffline ? edges.filter((edge) => edge !== 'top') : edges;

  return (
    <SafeAreaView edges={effectiveEdges} style={[styles.container, style]}>
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
});

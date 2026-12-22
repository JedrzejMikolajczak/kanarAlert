import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ApiProvider } from '../src/api';
import { OfflineBanner } from '../src/components';
import { AuthNoticeBanner, AuthProvider } from '../src/features/auth';
import { colors } from '../src/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ApiProvider>
        <AuthProvider>
          <View style={styles.root}>
            <StatusBar style="dark" />
            <OfflineBanner />
            <AuthNoticeBanner />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.background },
              }}
            />
          </View>
        </AuthProvider>
      </ApiProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
});

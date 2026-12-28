import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ReportOverlay } from '../../src/features/report';
import { TicketReminderBanner } from '../../src/features/ticket';
import { colors, MIN_TOUCH_TARGET, typography } from '../../src/theme';

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, 6);
  const tabBarHeight = MIN_TOUCH_TARGET + 8 + bottomPadding;

  return (
    <View style={styles.root}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.tabActive,
          tabBarInactiveTintColor: colors.tabInactive,
          tabBarLabelStyle: {
            ...typography.label,
          },
          tabBarItemStyle: {
            minHeight: MIN_TOUCH_TARGET,
            paddingVertical: 4,
          },
          tabBarStyle: {
            backgroundColor: colors.background,
            borderTopColor: colors.borderSubtle,
            borderTopWidth: StyleSheet.hairlineWidth,
            height: tabBarHeight,
            paddingBottom: bottomPadding,
          },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: MOBILE_TEXTS.tabs.plan,
            tabBarAccessibilityLabel: MOBILE_TEXTS.tabs.plan,
            tabBarIcon: ({ size, focused }) => (
              <Ionicons
                name={focused ? 'navigate' : 'navigate-outline'}
                size={size}
                color={focused ? colors.tabActive : colors.tabInactive}
                accessibilityElementsHidden
              />
            ),
          }}
        />
        <Tabs.Screen
          name="map"
          options={{
            title: MOBILE_TEXTS.tabs.map,
            tabBarAccessibilityLabel: MOBILE_TEXTS.tabs.map,
            tabBarIcon: ({ size, focused }) => (
              <Ionicons
                name={focused ? 'map' : 'map-outline'}
                size={size}
                color={focused ? colors.tabActive : colors.tabInactive}
                accessibilityElementsHidden
              />
            ),
          }}
        />
        <Tabs.Screen
          name="departures"
          options={{
            title: MOBILE_TEXTS.tabs.departures,
            tabBarAccessibilityLabel: MOBILE_TEXTS.tabs.departures,
            tabBarIcon: ({ size, focused }) => (
              <Ionicons
                name={focused ? 'time' : 'time-outline'}
                size={size}
                color={focused ? colors.tabActive : colors.tabInactive}
                accessibilityElementsHidden
              />
            ),
          }}
        />
        <Tabs.Screen
          name="account"
          options={{
            title: MOBILE_TEXTS.tabs.account,
            tabBarAccessibilityLabel: MOBILE_TEXTS.tabs.account,
            tabBarIcon: ({ size, focused }) => (
              <Ionicons
                name={focused ? 'person' : 'person-outline'}
                size={size}
                color={focused ? colors.tabActive : colors.tabInactive}
                accessibilityElementsHidden
              />
            ),
          }}
        />
      </Tabs>
      <ReportOverlay
        tabBarHeight={tabBarHeight}
        ticketReminderSlot={<TicketReminderBanner variant="dark" />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { REMINDER_TEXTS } from './texts';
import {
  REMINDER_DATA_SOURCE,
  type ReminderNotificationsAdapter,
  type ReminderPermissionStatus,
  type ScheduledReminderRequest,
} from './types';

export const ANDROID_REMINDER_STATUS_CHANNEL_ID = 'kanaralert-departure-status';
export const ANDROID_REMINDER_ALERTS_CHANNEL_ID = 'kanaralert-departure-alerts';

function mapPermissionStatus(
  settings: Notifications.NotificationPermissionsStatus,
): ReminderPermissionStatus {
  if (
    settings.granted ||
    settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  ) {
    return 'granted';
  }
  if (
    settings.status === 'denied' ||
    settings.ios?.status === Notifications.IosAuthorizationStatus.DENIED
  ) {
    return 'denied';
  }
  return 'undetermined';
}

function buildTrigger(request: ScheduledReminderRequest): Notifications.NotificationTriggerInput {
  const channelId = request.silent
    ? ANDROID_REMINDER_STATUS_CHANNEL_ID
    : ANDROID_REMINDER_ALERTS_CHANNEL_ID;

  if (request.delaySeconds <= 0) {
    return Platform.OS === 'android' ? { channelId } : null;
  }

  return {
    type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
    seconds: Math.max(1, Math.round(request.delaySeconds)),
    repeats: false,
    ...(Platform.OS === 'android' ? { channelId } : {}),
  };
}

/**
 * Cienki adapter na `expo-notifications` (tylko powiadomienia lokalne, bez push i bez SCHEDULE_EXACT_ALARM):
 * - na otwartej aplikacji nie pokazuje banera ani dźwięku (nie zasłania ekranu i nie dubluje paska podróży),
 *   ale zapisuje wpis na liście powiadomień / ekranie blokady (`shouldShowList: true`),
 * - na Androidzie zakłada dwa kanały (ciche podsumowanie + alerty z dźwiękiem) widoczne na ekranie blokady,
 * - nie pyta o zgodę automatycznie (tylko po jawnym wywołaniu `requestPermission`),
 * - nigdy nie loguje nazw linii ani przystanków.
 */
export function createExpoNotificationsAdapter(): ReminderNotificationsAdapter {
  let configurePromise: Promise<void> | null = null;

  const ensureConfigured = async (): Promise<void> => {
    if (configurePromise) {
      return configurePromise;
    }

    configurePromise = (async () => {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: false,
          shouldShowList: true,
          shouldPlaySound: false,
          shouldSetBadge: false,
        }),
      });

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync(ANDROID_REMINDER_STATUS_CHANNEL_ID, {
          name: REMINDER_TEXTS.channels.statusName,
          description: REMINDER_TEXTS.channels.statusDescription,
          importance: Notifications.AndroidImportance.LOW,
          sound: null,
          enableVibrate: false,
          showBadge: false,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });

        await Notifications.setNotificationChannelAsync(ANDROID_REMINDER_ALERTS_CHANNEL_ID, {
          name: REMINDER_TEXTS.channels.alertsName,
          description: REMINDER_TEXTS.channels.alertsDescription,
          importance: Notifications.AndroidImportance.HIGH,
          sound: 'default',
          enableVibrate: true,
          showBadge: false,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });
      }
    })();

    try {
      await configurePromise;
    } catch (error) {
      configurePromise = null;
      throw error;
    }
  };

  const getPermissionStatus = async (): Promise<ReminderPermissionStatus> => {
    const settings = await Notifications.getPermissionsAsync();
    return mapPermissionStatus(settings);
  };

  const requestPermission = async (): Promise<ReminderPermissionStatus> => {
    await ensureConfigured();
    const settings = await Notifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowSound: true,
        allowBadge: false,
      },
    });
    return mapPermissionStatus(settings);
  };

  const schedule = async (request: ScheduledReminderRequest): Promise<string> => {
    await ensureConfigured();
    const content: Notifications.NotificationContentInput = {
      title: request.title,
      body: request.body,
      sound: request.silent ? false : 'default',
      interruptionLevel: request.silent ? 'passive' : 'active',
      data: {
        source: REMINDER_DATA_SOURCE,
        ...(request.data ?? {}),
      },
    };

    return Notifications.scheduleNotificationAsync({
      identifier: request.identifier,
      content,
      trigger: buildTrigger(request),
    });
  };

  const cancelScheduled = async (identifier: string): Promise<void> => {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  };

  const getAllScheduledIdentifiers = async (): Promise<string[]> => {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    return scheduled.map((item) => item.identifier);
  };

  const dismissPresented = async (identifier: string): Promise<void> => {
    await Notifications.dismissNotificationAsync(identifier);
  };

  const getPresentedIdentifiers = async (): Promise<string[]> => {
    const presented = await Notifications.getPresentedNotificationsAsync();
    return presented.map((item) => item.request.identifier);
  };

  return {
    ensureConfigured,
    getPermissionStatus,
    requestPermission,
    schedule,
    cancelScheduled,
    getAllScheduledIdentifiers,
    dismissPresented,
    getPresentedIdentifiers,
  };
}

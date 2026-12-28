import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import {
  formatWarsawTimeHHMM,
  getWarsawParts,
  resolveCustomDeparture,
  warsawTimeToPickerDate,
} from './plannerTime';

export type DepartureTimeMode = 'now' | 'custom';

export type CustomTimeValue = {
  hour: number;
  minute: number;
};

type DepartureTimePickerProps = {
  nowMs: number;
  mode: DepartureTimeMode;
  customTime: CustomTimeValue | null;
  onSelectNow: () => void;
  onSelectCustomTime: (time: CustomTimeValue) => void;
};

export function DepartureTimePicker({
  nowMs,
  mode,
  customTime,
  onSelectNow,
  onSelectCustomTime,
}: DepartureTimePickerProps) {
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [draftTime, setDraftTime] = useState<CustomTimeValue>(() => {
    if (customTime) {
      return customTime;
    }
    const parts = getWarsawParts(nowMs);
    return { hour: parts.hour, minute: parts.minute };
  });

  const nowTimeLabel = formatWarsawTimeHHMM(nowMs);
  const resolvedCustom =
    mode === 'custom' && customTime
      ? resolveCustomDeparture(nowMs, customTime.hour, customTime.minute)
      : null;

  const openPicker = () => {
    const initial = customTime ?? {
      hour: getWarsawParts(nowMs).hour,
      minute: getWarsawParts(nowMs).minute,
    };
    setDraftTime(initial);
    setIsPickerOpen(true);
  };

  const handlePickerChange = (event: DateTimePickerEvent, selectedDate?: Date) => {
    if (Platform.OS === 'android') {
      setIsPickerOpen(false);
      if (event.type === 'set' && selectedDate) {
        onSelectCustomTime({
          hour: selectedDate.getHours(),
          minute: selectedDate.getMinutes(),
        });
      }
      return;
    }

    if (selectedDate) {
      setDraftTime({
        hour: selectedDate.getHours(),
        minute: selectedDate.getMinutes(),
      });
    }
  };

  const handleIosConfirm = () => {
    onSelectCustomTime(draftTime);
    setIsPickerOpen(false);
  };

  const pickerDate = warsawTimeToPickerDate(nowMs, draftTime.hour, draftTime.minute);
  const draftResolved = resolveCustomDeparture(nowMs, draftTime.hour, draftTime.minute);

  return (
    <View style={styles.container}>
      <View style={styles.segmentTrack}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: mode === 'now' }}
          accessibilityLabel={`${MOBILE_TEXTS.planner.departNow}, ${nowTimeLabel}`}
          onPress={() => {
            setIsPickerOpen(false);
            onSelectNow();
          }}
          style={({ pressed }) => [
            styles.segment,
            mode === 'now' && styles.segmentActive,
            pressed && styles.segmentPressed,
          ]}
        >
          <Ionicons
            name="time-outline"
            size={16}
            color={mode === 'now' ? colors.textPrimary : colors.textSecondary}
            accessibilityElementsHidden
          />
          <Text
            maxFontSizeMultiplier={1.35}
            numberOfLines={1}
            style={[styles.segmentText, mode === 'now' && styles.segmentTextActive]}
          >
            {MOBILE_TEXTS.planner.departNow} {nowTimeLabel}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: mode === 'custom' }}
          accessibilityLabel={
            resolvedCustom
              ? `${MOBILE_TEXTS.planner.departCustom}: ${resolvedCustom.dayLabel}, ${resolvedCustom.dateLabel}, ${resolvedCustom.timeLabel}`
              : MOBILE_TEXTS.planner.departCustom
          }
          onPress={openPicker}
          style={({ pressed }) => [
            styles.segment,
            mode === 'custom' && styles.segmentActive,
            pressed && styles.segmentPressed,
          ]}
        >
          <Ionicons
            name="calendar-outline"
            size={16}
            color={mode === 'custom' ? colors.textPrimary : colors.textSecondary}
            accessibilityElementsHidden
          />
          <Text
            maxFontSizeMultiplier={1.35}
            numberOfLines={1}
            style={[styles.segmentText, mode === 'custom' && styles.segmentTextActive]}
          >
            {resolvedCustom
              ? `${resolvedCustom.dayLabel}, ${resolvedCustom.timeLabel}`
              : MOBILE_TEXTS.planner.departCustom}
          </Text>
        </Pressable>
      </View>

      {isPickerOpen && Platform.OS === 'android' ? (
        <DateTimePicker
          value={pickerDate}
          mode="time"
          is24Hour
          display="default"
          onChange={handlePickerChange}
        />
      ) : null}

      {isPickerOpen && Platform.OS === 'ios' ? (
        <View style={styles.iosPickerBox}>
          <Text style={styles.iosPreviewText}>
            {draftResolved.dayLabel} ({draftResolved.dateLabel}), {draftResolved.timeLabel}
          </Text>
          <DateTimePicker
            value={pickerDate}
            mode="time"
            is24Hour
            display="spinner"
            locale="pl-PL"
            onChange={handlePickerChange}
          />
          <View style={styles.iosActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.planner.timePickerCancel}
              onPress={() => setIsPickerOpen(false)}
              style={({ pressed }) => [styles.iosSecondaryBtn, pressed && styles.iosBtnPressed]}
            >
              <Text maxFontSizeMultiplier={1.3} style={styles.iosSecondaryLabel}>
                {MOBILE_TEXTS.planner.timePickerCancel}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.planner.timePickerDone}
              onPress={handleIosConfirm}
              style={({ pressed }) => [styles.iosPrimaryBtn, pressed && styles.iosBtnPressed]}
            >
              <Text maxFontSizeMultiplier={1.3} style={styles.iosPrimaryLabel}>
                {MOBILE_TEXTS.planner.timePickerDone}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.xs,
  },
  segmentTrack: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    padding: 3,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
  },
  segment: {
    flex: 1,
    minWidth: 140,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  segmentActive: {
    backgroundColor: colors.background,
    borderColor: colors.border,
  },
  segmentPressed: {
    opacity: 0.75,
  },
  segmentText: {
    ...typography.caption,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    color: colors.textSecondary,
    flexShrink: 1,
  },
  segmentTextActive: {
    color: colors.textPrimary,
    fontWeight: '600',
  },
  iosPickerBox: {
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    gap: spacing.sm,
  },
  iosPreviewText: {
    ...typography.timeRegular,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  iosActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  iosSecondaryBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iosPrimaryBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iosBtnPressed: {
    opacity: 0.8,
  },
  iosSecondaryLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  iosPrimaryLabel: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
});

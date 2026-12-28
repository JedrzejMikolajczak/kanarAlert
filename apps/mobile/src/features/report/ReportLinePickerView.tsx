import { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type LineSummary, type StopGroup } from '@kanaralert/shared';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import type { SuggestedLineOption } from './reportDraft';

export type ReportLinePickerViewProps = {
  stop: StopGroup | null;
  upcomingLines: readonly SuggestedLineOption[];
  selectedLine: string | null;
  linesMap: ReadonlyMap<string, LineSummary>;
  onSelect: (line: string | null) => void;
};

/**
 * Wybór linii renderowany bezpośrednio wewnątrz arkusza „Zgłoś” (bez drugiego Modala,
 * który na iOS może zostać odrzucony przy otwartym arkuszu).
 */
export function ReportLinePickerView({
  stop,
  upcomingLines,
  selectedLine,
  linesMap,
  onSelect,
}: ReportLinePickerViewProps) {
  const [search, setSearch] = useState('');

  const allStopLines = useMemo(() => stop?.lines ?? [], [stop]);
  const query = search.trim().toLowerCase();

  const filteredUpcoming = useMemo(() => {
    if (!query) {
      return upcomingLines;
    }
    return upcomingLines.filter(
      (item) =>
        item.line.toLowerCase().includes(query) || item.headsign.toLowerCase().includes(query),
    );
  }, [upcomingLines, query]);

  const filteredStopLines = useMemo(() => {
    if (!query) {
      return allStopLines;
    }
    return allStopLines.filter((line) => line.toLowerCase().includes(query));
  }, [allStopLines, query]);

  const showSearch = allStopLines.length > 8;

  return (
    <View style={styles.container}>
      {stop ? <Text style={styles.stopSubtitle}>{stop.name}</Text> : null}

      {showSearch ? (
        <View style={styles.searchWrap}>
          <Ionicons
            name="search-outline"
            size={18}
            color={colors.textMuted}
            accessibilityElementsHidden
          />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={MOBILE_TEXTS.report.linePickerSearchPlaceholder}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.searchInput}
            accessibilityLabel={MOBILE_TEXTS.report.linePickerSearchPlaceholder}
          />
        </View>
      ) : null}

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: selectedLine === null }}
          onPress={() => onSelect(null)}
          style={({ pressed }) => [
            styles.optionRow,
            selectedLine === null && styles.optionSelected,
            pressed && styles.rowPressed,
          ]}
        >
          <Text style={styles.noLineText}>{MOBILE_TEXTS.report.noLineOptionTitle}</Text>
          {selectedLine === null ? (
            <Ionicons
              name="checkmark"
              size={20}
              color={colors.primary}
              accessibilityElementsHidden
            />
          ) : null}
        </Pressable>

        {filteredUpcoming.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{MOBILE_TEXTS.report.linePickerUpcomingTitle}</Text>
            {filteredUpcoming.map((item, idx) => {
              const info = linesMap.get(item.line);
              const isSelected = selectedLine === item.line;
              return (
                <Pressable
                  key={`${item.line}-${item.headsign}-${idx}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${MOBILE_TEXTS.report.lineLabel} ${item.line}, ${item.headsign}`}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => onSelect(item.line)}
                  style={({ pressed }) => [
                    styles.optionRow,
                    isSelected && styles.optionSelected,
                    pressed && styles.rowPressed,
                  ]}
                >
                  <View style={styles.lineLeft}>
                    <LineBadge line={item.line} color={info?.color} mode={info?.mode} />
                    <Text style={styles.headsign}>{item.headsign}</Text>
                  </View>
                  {isSelected ? (
                    <Ionicons
                      name="checkmark"
                      size={20}
                      color={colors.primary}
                      accessibilityElementsHidden
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{MOBILE_TEXTS.report.linePickerAllStopLinesTitle}</Text>
          {filteredStopLines.length === 0 ? (
            <Text style={styles.emptyText}>{MOBILE_TEXTS.report.linePickerEmpty}</Text>
          ) : (
            filteredStopLines.map((line) => {
              const info = linesMap.get(line);
              const isSelected = selectedLine === line;
              const modeLabel =
                info?.mode === 'tram'
                  ? MOBILE_TEXTS.map.tramLabel
                  : info?.mode === 'bus'
                    ? MOBILE_TEXTS.map.busLabel
                    : null;
              return (
                <Pressable
                  key={line}
                  accessibilityRole="button"
                  accessibilityLabel={
                    modeLabel
                      ? `${modeLabel} ${MOBILE_TEXTS.map.detailLinePrefix} ${line}`
                      : `${MOBILE_TEXTS.report.lineLabel} ${line}`
                  }
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => onSelect(line)}
                  style={({ pressed }) => [
                    styles.optionRow,
                    isSelected && styles.optionSelected,
                    pressed && styles.rowPressed,
                  ]}
                >
                  <View style={styles.lineLeft}>
                    <LineBadge line={line} color={info?.color} mode={info?.mode} />
                    {modeLabel ? <Text style={styles.modeText}>{modeLabel}</Text> : null}
                  </View>
                  {isSelected ? (
                    <Ionicons
                      name="checkmark"
                      size={20}
                      color={colors.primary}
                      accessibilityElementsHidden
                    />
                  ) : null}
                </Pressable>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: spacing.sm,
    minHeight: 280,
    maxHeight: 460,
    gap: spacing.sm,
  },
  stopSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
    paddingHorizontal: SCREEN_PADDING,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: SCREEN_PADDING,
    paddingHorizontal: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: {
    flex: 1,
    ...typography.body,
    color: colors.textPrimary,
    paddingVertical: spacing.sm,
  },
  scrollContent: {
    paddingBottom: spacing.md,
  },
  section: {
    marginTop: spacing.md,
  },
  sectionTitle: {
    ...typography.label,
    color: colors.textMuted,
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: spacing.xs,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.background,
    gap: spacing.sm,
  },
  optionSelected: {
    backgroundColor: colors.primarySoft,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  noLineText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    flex: 1,
  },
  lineLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
    flexShrink: 1,
  },
  headsign: {
    ...typography.body,
    color: colors.textPrimary,
    flex: 1,
    flexShrink: 1,
  },
  modeText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
  },
});

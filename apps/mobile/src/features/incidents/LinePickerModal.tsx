import { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type LineSummary } from '@kanaralert/shared';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';

type LinePickerModalProps = {
  visible: boolean;
  lines: LineSummary[];
  selectedLine: string | null;
  onSelect: (line: string | null) => void;
  onClose: () => void;
};

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) {
    return false;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.7;
}

export function LinePickerModal({
  visible,
  lines,
  selectedLine,
  onSelect,
  onClose,
}: LinePickerModalProps) {
  const [search, setSearch] = useState('');

  const filteredLines = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) {
      return lines;
    }
    return lines.filter((item) => item.line.toLowerCase().includes(query));
  }, [lines, search]);

  const handleSelect = (line: string | null) => {
    setSearch('');
    onSelect(line);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.title}>{MOBILE_TEXTS.map.filterLinePickerTitle}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.auth.cancelButton}
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={24} color={colors.textPrimary} />
          </Pressable>
        </View>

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
            placeholder={MOBILE_TEXTS.map.filterLineSearchPlaceholder}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            clearButtonMode="while-editing"
            style={styles.searchInput}
            accessibilityLabel={MOBILE_TEXTS.map.filterLineSearchPlaceholder}
          />
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: selectedLine === null }}
          onPress={() => handleSelect(null)}
          style={({ pressed }) => [
            styles.allOption,
            selectedLine === null && styles.optionSelected,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.allOptionText}>{MOBILE_TEXTS.map.filterAllLines}</Text>
          {selectedLine === null && (
            <Ionicons
              name="checkmark"
              size={20}
              color={colors.primary}
              accessibilityElementsHidden
            />
          )}
        </Pressable>

        <FlatList
          data={filteredLines}
          keyExtractor={(item) => item.line}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyText}>{MOBILE_TEXTS.map.filterLineEmpty}</Text>
            </View>
          }
          renderItem={({ item }) => {
            const isSelected = selectedLine === item.line;
            const light = isLightHexColor(item.color);
            const modeLabel =
              item.mode === 'tram' ? MOBILE_TEXTS.map.tramLabel : MOBILE_TEXTS.map.busLabel;

            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${modeLabel} ${MOBILE_TEXTS.map.detailLinePrefix} ${item.line}`}
                accessibilityState={{ selected: isSelected }}
                onPress={() => handleSelect(item.line)}
                style={({ pressed }) => [
                  styles.lineRow,
                  isSelected && styles.optionSelected,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.lineRowLeft}>
                  <View
                    style={[
                      styles.lineBadge,
                      {
                        backgroundColor: item.color,
                        borderColor: light ? colors.border : item.color,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.lineBadgeText,
                        { color: light ? colors.textPrimary : colors.textOnDark },
                      ]}
                    >
                      {item.line}
                    </Text>
                  </View>
                  <Text style={styles.modeText}>{modeLabel}</Text>
                </View>
                {isSelected && (
                  <Ionicons
                    name="checkmark"
                    size={20}
                    color={colors.primary}
                    accessibilityElementsHidden
                  />
                )}
              </Pressable>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  title: {
    ...typography.heading,
    color: colors.textPrimary,
  },
  closeButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    margin: spacing.lg,
    marginBottom: spacing.sm,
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
  allOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  allOptionText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
  },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  optionSelected: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primary,
  },
  lineRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  lineBadge: {
    minWidth: 48,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineBadgeText: {
    ...typography.bodyBold,
  },
  modeText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  emptyWrap: {
    paddingVertical: spacing.xl,
    alignItems: 'center',
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.75,
  },
});

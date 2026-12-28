import { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type LineSummary } from '@kanaralert/shared';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';

type LinePickerModalProps = {
  visible: boolean;
  lines: LineSummary[];
  selectedLine: string | null;
  onSelect: (line: string | null) => void;
  onClose: () => void;
};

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
            pressed && styles.rowPressed,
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
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyText}>{MOBILE_TEXTS.map.filterLineEmpty}</Text>
            </View>
          }
          renderItem={({ item }) => {
            const isSelected = selectedLine === item.line;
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
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.lineRowLeft}>
                  <LineBadge line={item.line} color={item.color} mode={item.mode} size="md" />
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
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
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
    marginRight: -spacing.sm,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: SCREEN_PADDING,
    marginTop: spacing.md,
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
    paddingHorizontal: SCREEN_PADDING,
    minHeight: MIN_TOUCH_TARGET,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.background,
  },
  allOptionText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: SCREEN_PADDING,
  },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SCREEN_PADDING,
    minHeight: MIN_TOUCH_TARGET + 4,
    backgroundColor: colors.background,
  },
  optionSelected: {
    backgroundColor: colors.primarySoft,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  lineRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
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

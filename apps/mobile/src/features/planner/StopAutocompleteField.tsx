import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type StopGroup } from '@kanaralert/shared';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { useStopSearch } from '../stops';
import { getAutocompleteListState, type PlaceSelection } from './plannerState';

type StopAutocompleteFieldProps = {
  label: string;
  placeholder: string;
  selection: PlaceSelection;
  query: string;
  hasLocation: boolean;
  errorMessage?: string | null;
  onChangeQuery: (text: string) => void;
  onSelectStop: (stop: StopGroup) => void;
  onSelectMyLocation: () => void;
  onClear: () => void;
};

/**
 * Pole wyszukiwania przystanku w Planerze oparte na wspólnym hooku `useStopSearch` (250 ms,
 * ochrona przed spóźnionymi odpowiedziami, retry). Lista podpowiedzi jest zsynchronizowana
 * z aktualnym tekstem pola (także po „Zamień”).
 */
export function StopAutocompleteField({
  label,
  placeholder,
  selection,
  query,
  hasLocation,
  errorMessage,
  onChangeQuery,
  onSelectStop,
  onSelectMyLocation,
  onClear,
}: StopAutocompleteFieldProps) {
  const [isFocused, setIsFocused] = useState(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopSearch = useStopSearch({ limit: 8 });
  const { setQuery: setSearchQuery, clear: clearSearch, query: searchQuery } = stopSearch;

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };
  }, []);

  // Synchronizuje kontroler wyszukiwania z aktualnym tekstem pola (np. po „Zamień” lub wyczyszczeniu).
  useEffect(() => {
    if (selection !== null) {
      if (searchQuery.length > 0) {
        clearSearch();
      }
      return;
    }
    if (query !== searchQuery) {
      setSearchQuery(query);
    }
  }, [selection, query, searchQuery, setSearchQuery, clearSearch]);

  const cancelBlurTimer = () => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  };

  const handleFocus = () => {
    cancelBlurTimer();
    setIsFocused(true);
  };

  const handleBlur = () => {
    cancelBlurTimer();
    blurTimerRef.current = setTimeout(() => {
      blurTimerRef.current = null;
      setIsFocused(false);
    }, 150);
  };

  const handleChangeText = (text: string) => {
    onChangeQuery(text);
  };

  const handleSelectStop = (stop: StopGroup) => {
    cancelBlurTimer();
    clearSearch();
    setIsFocused(false);
    onSelectStop(stop);
  };

  const handleSelectMyLocation = () => {
    cancelBlurTimer();
    clearSearch();
    setIsFocused(false);
    onSelectMyLocation();
  };

  const handleClear = () => {
    cancelBlurTimer();
    clearSearch();
    onClear();
  };

  const handleRetrySuggestions = () => {
    cancelBlurTimer();
    stopSearch.retry();
  };

  const isMyLocation = selection?.kind === 'my_location';
  const trimmedQuery = query.trim();
  const showMyLocationOption =
    isFocused &&
    hasLocation &&
    !isMyLocation &&
    (trimmedQuery.length === 0 ||
      MOBILE_TEXTS.planner.myLocationLabel.toLowerCase().includes(trimmedQuery.toLowerCase()));

  const listState = getAutocompleteListState({
    selection,
    query,
    debouncedQuery: stopSearch.debouncedQuery,
    isLoading: stopSearch.isLoading,
    error: stopSearch.error,
    hasSearched: stopSearch.hasSearched,
    stopsCount: stopSearch.stops.length,
  });

  const showSuggestionsPanel = isFocused && (showMyLocationOption || listState !== 'hidden');

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>
      <View
        style={[
          styles.inputRow,
          isFocused && styles.inputRowFocused,
          Boolean(errorMessage) && styles.inputRowError,
        ]}
      >
        <Ionicons
          name={isMyLocation ? 'locate' : 'location-outline'}
          size={20}
          color={isMyLocation ? colors.primary : colors.textSecondary}
          style={styles.leadingIcon}
          accessibilityElementsHidden
        />
        <TextInput
          value={query}
          onChangeText={handleChangeText}
          onFocus={handleFocus}
          onBlur={handleBlur}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          autoCorrect={false}
          autoCapitalize="words"
          returnKeyType="search"
          accessibilityLabel={label}
          style={[styles.input, isMyLocation && styles.inputMyLocation]}
        />
        {query.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${MOBILE_TEXTS.planner.clearFieldLabel}: ${label}`}
            onPress={handleClear}
            style={({ pressed }) => [styles.clearButton, pressed && styles.clearButtonPressed]}
          >
            <Ionicons
              name="close-circle"
              size={20}
              color={colors.textMuted}
              accessibilityElementsHidden
            />
          </Pressable>
        ) : null}
      </View>

      {errorMessage ? (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {errorMessage}
        </Text>
      ) : null}

      {showSuggestionsPanel ? (
        <View style={styles.suggestionsBox}>
          {showMyLocationOption ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.planner.myLocationLabel}
              onPress={handleSelectMyLocation}
              style={({ pressed }) => [
                styles.suggestionRow,
                pressed && styles.suggestionRowPressed,
              ]}
            >
              <Ionicons
                name="locate"
                size={18}
                color={colors.primary}
                accessibilityElementsHidden
              />
              <View style={styles.suggestionTextWrap}>
                <Text style={styles.myLocationTitle}>{MOBILE_TEXTS.planner.myLocationLabel}</Text>
                <Text style={styles.suggestionSubtitle}>{MOBILE_TEXTS.planner.myLocationHint}</Text>
              </View>
            </Pressable>
          ) : null}

          {listState === 'loading' ? (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.statusText}>{MOBILE_TEXTS.planner.loadingSuggestions}</Text>
            </View>
          ) : null}

          {listState === 'error' ? (
            <View style={styles.errorRow}>
              <Text style={styles.suggestionErrorText}>
                {MOBILE_TEXTS.planner.suggestionsError}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.states.retry}
                onPress={handleRetrySuggestions}
                style={({ pressed }) => [styles.retryBtn, pressed && styles.retryBtnPressed]}
              >
                <Text style={styles.retryBtnText}>{MOBILE_TEXTS.states.retry}</Text>
              </Pressable>
            </View>
          ) : null}

          {listState === 'empty' ? (
            <View style={styles.statusRow}>
              <Text style={styles.statusText}>{MOBILE_TEXTS.planner.noSuggestions}</Text>
            </View>
          ) : null}

          {listState === 'results'
            ? stopSearch.stops.map((stop) => (
                <Pressable
                  key={stop.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${stop.name}${stop.lines.length > 0 ? `, linie ${stop.lines.slice(0, 6).join(', ')}` : ''}`}
                  onPress={() => handleSelectStop(stop)}
                  style={({ pressed }) => [
                    styles.suggestionRow,
                    pressed && styles.suggestionRowPressed,
                  ]}
                >
                  <Ionicons
                    name="bus-outline"
                    size={18}
                    color={colors.textSecondary}
                    accessibilityElementsHidden
                  />
                  <View style={styles.suggestionTextWrap}>
                    <Text style={styles.suggestionName}>{stop.name}</Text>
                    {stop.lines.length > 0 ? (
                      <Text style={styles.suggestionSubtitle} numberOfLines={2}>
                        {MOBILE_TEXTS.planner.linesPrefix} {stop.lines.join(', ')}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ))
            : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: spacing.xs,
  },
  label: {
    ...typography.label,
    color: colors.textSecondary,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingLeft: spacing.md,
  },
  inputRowFocused: {
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  inputRowError: {
    borderColor: colors.danger,
  },
  leadingIcon: {
    marginRight: spacing.sm,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_TARGET,
    paddingVertical: spacing.sm,
    paddingRight: spacing.sm,
    ...typography.body,
    color: colors.textPrimary,
  },
  inputMyLocation: {
    color: colors.primary,
    fontWeight: '600',
  },
  clearButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearButtonPressed: {
    opacity: 0.65,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
  },
  suggestionsBox: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  suggestionRowPressed: {
    backgroundColor: colors.primarySoft,
  },
  suggestionTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  suggestionName: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  myLocationTitle: {
    ...typography.bodyBold,
    color: colors.primary,
  },
  suggestionSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  statusText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  errorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  suggestionErrorText: {
    ...typography.caption,
    color: colors.danger,
    flex: 1,
    minWidth: 0,
  },
  retryBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnPressed: {
    backgroundColor: colors.primarySoft,
  },
  retryBtnText: {
    ...typography.label,
    color: colors.primary,
  },
});

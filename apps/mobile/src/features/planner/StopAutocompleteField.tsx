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
  embedded?: boolean;
  markerKind?: 'origin' | 'destination';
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
  embedded = false,
  markerKind = 'origin',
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
    <View style={embedded ? styles.wrapperEmbedded : styles.wrapper}>
      {!embedded ? <Text style={styles.label}>{label}</Text> : null}
      <View
        style={[
          embedded ? styles.inputRowEmbedded : styles.inputRow,
          !embedded && isFocused && styles.inputRowFocused,
          !embedded && Boolean(errorMessage) && styles.inputRowError,
          embedded && isFocused && styles.inputRowEmbeddedFocused,
        ]}
      >
        <View style={styles.leadingWrap} accessibilityElementsHidden>
          {isMyLocation ? (
            <Ionicons name="locate" size={18} color={colors.textPrimary} />
          ) : markerKind === 'origin' ? (
            <View style={styles.originDot} />
          ) : (
            <View style={styles.destinationSquare} />
          )}
        </View>
        <TextInput
          value={query}
          onChangeText={handleChangeText}
          onFocus={handleFocus}
          onBlur={handleBlur}
          placeholder={embedded ? label : placeholder}
          placeholderTextColor={colors.textMuted}
          autoCorrect={false}
          autoCapitalize="words"
          returnKeyType="search"
          accessibilityLabel={label}
          maxFontSizeMultiplier={1.35}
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
              size={18}
              color={colors.textMuted}
              accessibilityElementsHidden
            />
          </Pressable>
        ) : null}
      </View>

      {errorMessage ? (
        <Text
          accessibilityRole="alert"
          style={[styles.errorText, embedded && styles.errorTextEmbedded]}
        >
          {errorMessage}
        </Text>
      ) : null}

      {showSuggestionsPanel ? (
        <View style={[styles.suggestionsBox, embedded && styles.suggestionsBoxEmbedded]}>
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
                color={colors.textPrimary}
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
              <ActivityIndicator size="small" color={colors.textPrimary} />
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
                <Text maxFontSizeMultiplier={1.3} style={styles.retryBtnText}>
                  {MOBILE_TEXTS.states.retry}
                </Text>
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
                  <View style={styles.suggestionTextWrap}>
                    <Text style={styles.suggestionName} numberOfLines={1}>
                      {stop.name}
                    </Text>
                    {stop.lines.length > 0 ? (
                      <Text style={styles.suggestionSubtitle} numberOfLines={1}>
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
  wrapperEmbedded: {
    gap: 0,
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
    borderColor: colors.textPrimary,
    borderWidth: 1.5,
  },
  inputRowError: {
    borderColor: colors.danger,
  },
  inputRowEmbedded: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_TARGET,
    paddingLeft: spacing.md,
  },
  inputRowEmbeddedFocused: {
    backgroundColor: colors.surface,
  },
  leadingWrap: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  originDot: {
    width: 9,
    height: 9,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.textPrimary,
    backgroundColor: colors.background,
  },
  destinationSquare: {
    width: 9,
    height: 9,
    borderRadius: 2,
    backgroundColor: colors.textPrimary,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_TARGET,
    paddingVertical: spacing.sm,
    paddingRight: spacing.xs,
    fontSize: typography.body.fontSize,
    fontWeight: typography.body.fontWeight,
    color: colors.textPrimary,
  },
  inputMyLocation: {
    color: colors.textPrimary,
    fontWeight: '600',
  },
  clearButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearButtonPressed: {
    opacity: 0.6,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
  },
  errorTextEmbedded: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
  suggestionsBox: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  suggestionsBoxEmbedded: {
    borderWidth: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    borderRadius: 0,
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
    backgroundColor: colors.surfaceMuted,
  },
  suggestionTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  suggestionName: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  myLocationTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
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
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  retryBtnText: {
    ...typography.label,
    color: colors.textPrimary,
  },
});

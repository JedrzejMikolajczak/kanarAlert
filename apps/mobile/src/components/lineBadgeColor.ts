import type { TransportMode } from '@kanaralert/shared';

const DARK_TEXT_COLOR = '#000000';
const LIGHT_TEXT_COLOR = '#FFFFFF';
const WHITE_SURFACE_COLOR = '#FFFFFF';
const LIGHT_BG_BORDER_COLOR = '#94A3B8';
const FALLBACK_TRAM_COLOR = '#1D4ED8';
const FALLBACK_BUS_COLOR = '#475569';
const FALLBACK_NEUTRAL_COLOR = '#F1F5F9';

/**
 * Minimalny kontrast tła plakietki z białym tłem ekranu, poniżej którego
 * dodajemy wyraźne obramowanie (np. dla 58 linii ZTM w kolorze #FFFFFF).
 */
const MIN_SURFACE_CONTRAST_WITHOUT_BORDER = 1.5;

export type LineBadgeColors = {
  backgroundColor: string;
  textColor: string;
  borderColor: string;
  needsBorder: boolean;
  contrastRatio: number;
};

type RgbColor = {
  r: number;
  g: number;
  b: number;
};

export function normalizeHexColor(color: string | null | undefined): string | null {
  if (!color) {
    return null;
  }
  const trimmed = color.trim();
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;

  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    const expanded = raw
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  return null;
}

function parseHexToRgb(hex: string): RgbColor {
  const clean = hex.slice(1);
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * Względna luminancja koloru zgodnie ze standardem WCAG 2.1 (zakres 0..1).
 */
export function getRelativeLuminance(hex: string): number {
  const normalized = normalizeHexColor(hex);
  if (!normalized) {
    return 0;
  }
  const { r, g, b } = parseHexToRgb(normalized);
  return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

/**
 * Współczynnik kontrastu WCAG 2.1 pomiędzy dwoma kolorami hex (zakres 1..21).
 */
export function getContrastRatio(hexA: string, hexB: string): number {
  const lumA = getRelativeLuminance(hexA);
  const lumB = getRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Dobiera kolor tekstu (#000000 lub #FFFFFF) o wyższym kontraście WCAG (zawsze >= 4.5:1)
 * oraz dodaje obramowanie, gdy tło plakietki zlewa się z białym tłem aplikacji.
 */
export function resolveLineBadgeColors(
  color?: string | null,
  mode?: TransportMode,
): LineBadgeColors {
  const fallbackBg =
    mode === 'tram'
      ? FALLBACK_TRAM_COLOR
      : mode === 'bus'
        ? FALLBACK_BUS_COLOR
        : FALLBACK_NEUTRAL_COLOR;

  const backgroundColor = normalizeHexColor(color) ?? fallbackBg;
  const contrastWithDark = getContrastRatio(backgroundColor, DARK_TEXT_COLOR);
  const contrastWithLight = getContrastRatio(backgroundColor, LIGHT_TEXT_COLOR);

  const useDarkText = contrastWithDark >= contrastWithLight;
  const textColor = useDarkText ? DARK_TEXT_COLOR : LIGHT_TEXT_COLOR;
  const contrastRatio = useDarkText ? contrastWithDark : contrastWithLight;

  const surfaceContrast = getContrastRatio(backgroundColor, WHITE_SURFACE_COLOR);
  const needsBorder = surfaceContrast < MIN_SURFACE_CONTRAST_WITHOUT_BORDER;

  return {
    backgroundColor,
    textColor,
    borderColor: needsBorder ? LIGHT_BG_BORDER_COLOR : backgroundColor,
    needsBorder,
    contrastRatio,
  };
}

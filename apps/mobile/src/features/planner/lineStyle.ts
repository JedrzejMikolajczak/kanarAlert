import { getRelativeLuminance, normalizeHexColor } from '../../components/lineBadgeColor';
import { colors } from '../../theme';

export type LineMapColors = {
  strokeColor: string;
  casingColor: string | null;
};

/**
 * Dobiera kolory linii na mapie. Bardzo jasne kolory (w tym #FFFFFF)
 * otrzymują ciemną obwódkę (casing), aby były czytelne na jasnej mapie.
 */
export function getLineMapColors(hex: string): LineMapColors {
  const normalized = normalizeHexColor(hex);
  if (!normalized) {
    return {
      strokeColor: colors.primary,
      casingColor: null,
    };
  }

  if (getRelativeLuminance(normalized) >= 0.7) {
    return {
      strokeColor: normalized,
      casingColor: colors.textPrimary,
    };
  }
  return {
    strokeColor: normalized,
    casingColor: null,
  };
}

import { describe, expect, it } from 'vitest';
import { getContrastRatio, normalizeHexColor, resolveLineBadgeColors } from './lineBadgeColor';

/**
 * Wszystkie unikalne kolory linii z archiwum GTFS ZTM Poznań (20261215_20261223.zip).
 */
const ZTM_POZNAN_GTFS_COLORS = [
  '#000000',
  '#003594',
  '#004F71',
  '#009639',
  '#115722',
  '#3CDBC0',
  '#440099',
  '#525252',
  '#6CC24A',
  '#8E364C',
  '#946037',
  '#A2AAAD',
  '#AD841F',
  '#CBA3D8',
  '#D0006F',
  '#DA291C',
  '#F1B434',
  '#FEDB00',
  '#FF671F',
  '#FFFFFF',
] as const;

describe('lineBadgeColor', () => {
  it('normalizuje poprawne kolory hex i odrzuca błędne', () => {
    expect(normalizeHexColor('#ffffff')).toBe('#FFFFFF');
    expect(normalizeHexColor('6cc24a')).toBe('#6CC24A');
    expect(normalizeHexColor('#f0a')).toBe('#FF00AA');
    expect(normalizeHexColor('invalid')).toBeNull();
    expect(normalizeHexColor('')).toBeNull();
    expect(normalizeHexColor(null)).toBeNull();
  });

  it('zapewnia kontrast WCAG AA (>= 4.5:1) dla wszystkich kolorów linii ZTM Poznań', () => {
    for (const color of ZTM_POZNAN_GTFS_COLORS) {
      const resolved = resolveLineBadgeColors(color);
      const ratio = getContrastRatio(resolved.backgroundColor, resolved.textColor);
      expect(ratio, `Kontrast dla ${color} (${resolved.textColor})`).toBeGreaterThanOrEqual(4.5);
      expect(resolved.contrastRatio).toBeCloseTo(ratio, 5);
    }
  });

  it('zapewnia kontrast WCAG AA dla skrajnych kolorów pośrednich i fallbacków', () => {
    const edgeColors = ['#777777', '#808080', '#767676', '#FFFF00', '#00FF00', '#00FFFF'];
    for (const color of edgeColors) {
      const resolved = resolveLineBadgeColors(color);
      expect(getContrastRatio(resolved.backgroundColor, resolved.textColor)).toBeGreaterThanOrEqual(
        4.5,
      );
    }

    for (const mode of ['tram', 'bus', undefined] as const) {
      const fallback = resolveLineBadgeColors(undefined, mode);
      expect(getContrastRatio(fallback.backgroundColor, fallback.textColor)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('dodaje obramowanie i ciemny tekst dla białego i bardzo jasnego tła', () => {
    const whiteBadge = resolveLineBadgeColors('#FFFFFF');
    expect(whiteBadge.backgroundColor).toBe('#FFFFFF');
    expect(whiteBadge.textColor).toBe('#000000');
    expect(whiteBadge.needsBorder).toBe(true);
    expect(whiteBadge.borderColor).not.toBe('#FFFFFF');

    const yellowBadge = resolveLineBadgeColors('#FEDB00');
    expect(yellowBadge.textColor).toBe('#000000');
    expect(yellowBadge.needsBorder).toBe(true);

    const darkBadge = resolveLineBadgeColors('#003594');
    expect(darkBadge.textColor).toBe('#FFFFFF');
    expect(darkBadge.needsBorder).toBe(false);
  });
});

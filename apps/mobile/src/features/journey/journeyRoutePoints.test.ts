import { mockPlan, type Journey, type RideLeg } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { buildJourneyRouteGeometry } from './journeyRoutePoints';

const DIRECT_JOURNEY: Journey = mockPlan.journeys[0]!;
const TRANSFER_JOURNEY: Journey = mockPlan.journeys[1]!;

describe('buildJourneyRouteGeometry', () => {
  it('buduje odcinki piesze i przejazdu oraz punkty wsiadania i wysiadania dla połączenia bezpośredniego', () => {
    const geometry = buildJourneyRouteGeometry(DIRECT_JOURNEY);

    expect(geometry.segments.map((s) => s.kind)).toEqual(['walk', 'ride']);
    const rideSeg = geometry.segments[1];
    expect(rideSeg?.kind).toBe('ride');
    if (rideSeg?.kind === 'ride') {
      expect(rideSeg.line).toBe('16');
      expect(rideSeg.colors.strokeColor).toBe('#1D4ED8');
    }

    // Dojście jest krótkie (> 35 m: ~46 m w mocku), więc ma start, wsiadanie i cel
    expect(geometry.markers.some((m) => m.kind === 'board')).toBe(true);
    expect(geometry.markers.some((m) => m.kind === 'end')).toBe(true);
  });

  it('dodaje punkt przesiadki dla połączenia z przesiadką i obwódkę dla jasnego koloru linii', () => {
    const whiteRideJourney: Journey = {
      ...TRANSFER_JOURNEY,
      legs: TRANSFER_JOURNEY.legs.map((leg) =>
        leg.kind === 'ride' && leg.line === '5' ? ({ ...leg, color: '#FFFFFF' } as RideLeg) : leg,
      ),
    };

    const geometry = buildJourneyRouteGeometry(whiteRideJourney);

    const firstRide = geometry.segments[0];
    expect(firstRide?.kind).toBe('ride');
    if (firstRide?.kind === 'ride') {
      expect(firstRide.colors.strokeColor).toBe('#FFFFFF');
      expect(firstRide.colors.casingColor).not.toBeNull();
    }

    expect(geometry.markers.map((m) => m.kind)).toEqual(['board', 'transfer', 'end']);
  });

  it('obsługuje połączenie wyłącznie piesze (jeden odcinek pieszy, start i cel)', () => {
    const walkLeg = DIRECT_JOURNEY.legs.find((leg) => leg.kind === 'walk')!;
    const walkOnly: Journey = {
      ...DIRECT_JOURNEY,
      id: 'walk-only',
      transfers: 0,
      legs: [
        {
          ...walkLeg,
          from: 'Politechnika',
          to: 'Rondo Śródka',
          path: [
            { lat: 52.4036, lon: 16.9494 },
            { lat: 52.4092, lon: 16.9571 },
          ],
        },
      ],
    };

    const geometry = buildJourneyRouteGeometry(walkOnly);
    expect(geometry.segments).toHaveLength(1);
    expect(geometry.segments[0]?.kind).toBe('walk');
    expect(geometry.markers.map((m) => m.kind)).toEqual(['start', 'end']);
  });
});

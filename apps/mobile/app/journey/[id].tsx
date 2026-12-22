import { useLocalSearchParams } from 'expo-router';
import { JourneyDetailsScreenView } from '../../src/features/planner';

export default function JourneyDetailsScreen() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const journeyId = Array.isArray(params.id) ? params.id[0] : params.id;
  return <JourneyDetailsScreenView journeyId={journeyId} />;
}

import { MOBILE_TEXTS } from '@kanaralert/shared';
import { PlaceholderTabScreen } from '../../src/components';

export default function DeparturesTabScreen() {
  return (
    <PlaceholderTabScreen
      title={MOBILE_TEXTS.tabs.departures}
      description={MOBILE_TEXTS.placeholders.departuresDescription}
    />
  );
}

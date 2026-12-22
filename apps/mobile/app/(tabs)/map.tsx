import { MOBILE_TEXTS } from '@kanaralert/shared';
import { PlaceholderTabScreen } from '../../src/components';

export default function MapTabScreen() {
  return (
    <PlaceholderTabScreen
      title={MOBILE_TEXTS.tabs.map}
      description={MOBILE_TEXTS.placeholders.mapDescription}
    />
  );
}

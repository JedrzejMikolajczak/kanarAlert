import { MOBILE_TEXTS } from '@kanaralert/shared';
import { PlaceholderTabScreen } from '../../src/components';

export default function PlanTabScreen() {
  return (
    <PlaceholderTabScreen
      title={MOBILE_TEXTS.tabs.plan}
      description={MOBILE_TEXTS.placeholders.planDescription}
    />
  );
}

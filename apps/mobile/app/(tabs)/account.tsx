import { MOBILE_TEXTS } from '@kanaralert/shared';
import { PlaceholderTabScreen } from '../../src/components';

export default function AccountTabScreen() {
  return (
    <PlaceholderTabScreen
      title={MOBILE_TEXTS.tabs.account}
      description={MOBILE_TEXTS.placeholders.accountDescription}
    />
  );
}

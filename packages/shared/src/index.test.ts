import { describe, expect, it } from 'vitest';
import { APP_NAME } from './index';

describe('@kanaralert/shared', () => {
  it('exports application name', () => {
    expect(APP_NAME).toBe('KanarAlert');
  });
});

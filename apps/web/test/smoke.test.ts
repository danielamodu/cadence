import { describe, expect, it } from 'vitest';

import { APP_NAME } from '../src/App.js';

describe('web smoke', () => {
  it('exports app name', () => {
    expect(APP_NAME).toBe('Cadence');
  });
});

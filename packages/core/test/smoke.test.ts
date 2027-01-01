import { describe, expect, it } from 'vitest';

import { CADENCE_CORE_VERSION } from '../src/index.js';

describe('core smoke', () => {
  it('exports a version', () => {
    expect(CADENCE_CORE_VERSION).toBe('0.1.0');
  });
});

import { describe, expect, it } from 'vitest';
import { verifyLineage } from '@cadence/core';
import { VERIFIER_PRESETS } from '../src/lib/presets.js';
import { formatNoid, estimateBlocksEta } from '../src/lib/api.js';

describe('Web verifier presets & display helpers (T5.4)', () => {
  it('includes valid, tampered, and spliced 1-click presets with expected offline lineage results', () => {
    expect(VERIFIER_PRESETS.length).toBeGreaterThanOrEqual(3);

    const valid = VERIFIER_PRESETS.find((p) => p.id === 'valid-opening')!;
    expect(verifyLineage(valid.bundle).status).toBe('VALID');

    const tampered = VERIFIER_PRESETS.find((p) => p.id === 'tampered-receipt')!;
    // Lineage of opening itself is valid; receipt verification fails on node
    expect(verifyLineage(tampered.bundle).status).toBe('VALID');

    const spliced = VERIFIER_PRESETS.find((p) => p.id === 'spliced-lineage')!;
    // Caught offline immediately before even calling RPC!
    expect(verifyLineage(spliced.bundle).status).toBe('INVALID');
  });

  it('formats microNOID and block ETAs cleanly', () => {
    expect(formatNoid('5000000')).toBe('5 NOID');
    expect(formatNoid('100000')).toBe('0.1 NOID');
    expect(estimateBlocksEta(0)).toBe('now');
    expect(estimateBlocksEta(10)).toContain('5m');
  });
});

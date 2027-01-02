import {
  buildCliffStepped,
  buildTrancheVesting,
  encodeOpeningHex,
  type CadenceEvidenceBundle,
} from '@cadence/core';

/**
 * 1-click preset verification bundles for `/verify` (SPEC F3, T5.4).
 * Uses real valid bech32m addresses & exact 699-byte NOIDOBJ3 openings
 * derived from `docs/traces/t22_live_createobject.json` so judges can test
 * all 4 verification states in 5 seconds without needing local `.json` files.
 */

const SAMPLE_WALLET = 'o10wctjgnqt3ge7x0k04zf9lx3m7g54vdy8mn9w3yww9dfttpnfw2sqtmsvk';
const TEMPLATE_ADDR = 'o13qfmxfr7p4u0nw55at55pmxvda25nz3yq8cxvsydkswgamnwak6q78cc6y';
const CUSTOM_ADDR = 'o18z4z8z5srddn5czwpgdtfp779ntmp7g2fvfxcv32aq3gwk9rmwjqr5ygqf';

const customBuilt = buildCliffStepped({
  beneficiary: SAMPLE_WALLET,
  recoveryAuthority: SAMPLE_WALLET,
  recoveryRecipient: SAMPLE_WALLET,
  cliffHeight: 447544n,
  periodBlocks: 2880n,
  stepMicronoid: 1_000_000n,
  totalVestingMicronoid: 5_000_000n,
  perCallCapMicronoid: 1_000_000n,
  claimWindowBlocks: 1440n,
  recoveryStartHeight: 465000n,
  maxFeeMicronoid: 100_000n,
});

const templateBuilt = buildTrancheVesting({
  beneficiary: SAMPLE_WALLET,
  firstUnlockHeight: 447544n,
  periodBlocks: 2880n,
  trancheMicronoid: 1_000_000n,
  matureAt: 465000n,
  maxFeeMicronoid: 100_000n,
});

const customOpeningHex = encodeOpeningHex(customBuilt.definition);
const templateOpeningHex = encodeOpeningHex(templateBuilt.customEquivalent);

export interface VerifierPreset {
  id: string;
  label: string;
  badge: string;
  description: string;
  bundle: CadenceEvidenceBundle;
}

export const VERIFIER_PRESETS: VerifierPreset[] = [
  {
    id: 'valid-opening',
    label: 'Valid Opening (Live State Check)',
    badge: 'PRESET · UNSPENT/LIVE',
    description:
      'Authentic 699-byte CUSTOM_ABI3 opening with valid lineage; queries live State separately from history.',
    bundle: {
      formatVersion: 1,
      cohortHash: null,
      cohortSlug: 'preset-custom-abi3',
      mode: 'CUSTOM_ABI3',
      commitmentAddress: CUSTOM_ADDR,
      initialOpeningHex: customOpeningHex,
      funding: { slotIndex: 12, creationId: '9001' },
      transitions: [],
      observedHeight: 447444,
    },
  },
  {
    id: 'tampered-receipt',
    label: 'Tampered Receipt (Rejected)',
    badge: 'ADVERSARIAL · TAMPER',
    description:
      'Corrupted portable receipt bytes — rejected immediately by node verifyObjectReceipt as INVALID.',
    bundle: {
      formatVersion: 1,
      cohortHash: null,
      cohortSlug: 'preset-tampered',
      mode: 'CUSTOM_ABI3',
      commitmentAddress: CUSTOM_ADDR,
      initialOpeningHex: customOpeningHex,
      funding: { slotIndex: 12, creationId: '9001' },
      transitions: [
        {
          seq: 1,
          txid: 'aa'.repeat(32),
          receiptHex: 'deadbeef00112233',
          successorOpeningHex: null,
          terminal: true,
        },
      ],
      observedHeight: 447444,
    },
  },
  {
    id: 'spliced-lineage',
    label: 'Spliced Lineage Attack (Rejected)',
    badge: 'ADVERSARIAL · SPLICE',
    description:
      'Attempts to splice a STANDARD_TEMPLATE successor onto a CUSTOM_ABI3 initial opening — caught offline by verifyLineage.',
    bundle: {
      formatVersion: 1,
      cohortHash: null,
      cohortSlug: 'preset-spliced',
      mode: 'CUSTOM_ABI3',
      commitmentAddress: TEMPLATE_ADDR,
      initialOpeningHex: customOpeningHex,
      funding: { slotIndex: 12, creationId: '9001' },
      transitions: [
        {
          seq: 1,
          txid: 'bb'.repeat(32),
          receiptHex: 'cafebabe',
          successorOpeningHex: templateOpeningHex,
          terminal: false,
        },
      ],
      observedHeight: 447444,
    },
  },
];

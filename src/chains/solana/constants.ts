import type {
  ChainAccent,
  LiveChainId,
  MascotSpecies,
  ProducerColorKey,
  ProtocolGuideData,
  ProtocolPhase,
  ProtocolSpecData,
} from '../../core/protocol.ts';
import type { ClientReference } from '../../core/types.ts';

export const SOLANA_CHAIN_ID: LiveChainId = 'solana-alpenglow';
export const SOLANA_CHAIN_NAME = 'Solana';
export const SOLANA_SHORT_NAME = 'SOL';
export const SOLANA_FORK_NAME = 'Alpenglow';
export const SOLANA_MASCOT_SPECIES: MascotSpecies = 'shiba';

export const SOLANA_ACCENT: ChainAccent = {
  primaryLight: '#177E68',
  primaryDark: '#74DFC4',
  softLight: '#DCF6EF',
  softDark: '#1C3F3A',
};

export const AGAVE_REPO = 'anza-xyz/agave';
export const AGAVE_BRANCH = 'master';
export const AGAVE_COMMIT = 'b9b952e8cff664772328ca22ba00a6b5d4c71316';

export const SIMD_REPO = 'solana-foundation/solana-improvement-documents';
export const SIMD_BRANCH = 'main';
export const SIMD_COMMIT = '1974773ff2279699b534e41934248c40a1413bfa';

export const SLOT_DURATION_MS = 400;
export const NUM_CONSECUTIVE_LEADER_SLOTS = 4;
export const DELTA_MS = 250;
export const DELTA_TIMEOUT_MS = 400;
export const DELTA_STANDSTILL_MS = 10_000;
export const STANDSTILL_BACKOFF_BASE = 1.05;
export const STANDSTILL_MAX_TIMEOUT_MS = 3_600_000;
export const SLOTS_PER_EPOCH = 432_000;

export const VISUAL_SLOT_DURATION_MS = 8_000;
export const REAL_CADENCE_TAG = '400ms slot · slow-mo';

export const BYZANTINE_TOLERANCE_PCT = 20;
export const OFFLINE_TOLERANCE_PCT = 20;
export const CRASH_TOLERANCE_PCT = 40;
export const MAX_ACTIVE_VALIDATORS = 2_000;
export const VALIDATOR_ADMISSION_TICKET_SOL = 0.8;
export const REWARD_SETTLEMENT_SLOT_DELAY = 8;

export const SHREDS_PER_SLICE = 64;
export const DATA_SHREDS_THRESHOLD = 32;
export const CODING_SHREDS_COUNT = 32;

export const FAST_FINALIZE_THRESHOLD_PCT = 80;
export const SLOW_NOTARIZE_THRESHOLD_PCT = 60;
export const SLOW_FINALIZE_THRESHOLD_PCT = 60;
export const SKIP_THRESHOLD_PCT = 60;
export const NOTAR_FALLBACK_THRESHOLD_PCT = 60;
export const MAX_FALLBACK_BLOCKS = 4;

export const SAFE_TO_NOTAR_DIRECT_PCT = 40;
export const SAFE_TO_NOTAR_COMBINED_MIN_NOTAR_PCT = 20;
export const SAFE_TO_NOTAR_COMBINED_TOTAL_PCT = 60;
export const SAFE_TO_SKIP_THRESHOLD_PCT = 40;

export interface SolanaValidatorProfile {
  readonly id: string;
  readonly name: string;
  readonly clientLabel: string;
  readonly colorKey: ProducerColorKey;
  readonly stakePct: number;
  readonly region: string;
}

export const SOLANA_VALIDATORS: readonly SolanaValidatorProfile[] = [
  {
    id: 'bonk-pup',
    name: 'BonkPup',
    clientLabel: 'Agave · Votor',
    colorKey: 'coral',
    stakePct: 28,
    region: 'Tokyo · 28% stake',
  },
  {
    id: 'samo-node',
    name: 'SamoNode',
    clientLabel: 'Agave · Votor',
    colorKey: 'mint',
    stakePct: 26,
    region: 'Frankfurt · 26% stake',
  },
  {
    id: 'anza-relay',
    name: 'AnzaRelay',
    clientLabel: 'Agave · Rotor',
    colorKey: 'amber',
    stakePct: 24,
    region: 'New York · 24% stake',
  },
  {
    id: 'firedancer',
    name: 'Firedancer',
    clientLabel: 'Jump · C/Tile',
    colorKey: 'slate',
    stakePct: 22,
    region: 'Amsterdam · 22% stake',
  },
];

export const SOLANA_REFS = {
  certificateThresholds: {
    repo: AGAVE_REPO,
    branch: AGAVE_BRANCH,
    commit: AGAVE_COMMIT,
    file: 'votor-messages/src/certificate.rs',
    symbol: 'CertificateType::limits_and_vote_types',
    line: 111,
  },
  fallbackSafety: {
    repo: AGAVE_REPO,
    branch: AGAVE_BRANCH,
    commit: AGAVE_COMMIT,
    file: 'votor/src/common.rs',
    symbol: 'SAFE_TO_NOTAR_MIN_NOTARIZE_ONLY',
    line: 12,
  },
  votorPool: {
    repo: AGAVE_REPO,
    branch: AGAVE_BRANCH,
    commit: AGAVE_COMMIT,
    file: 'votor/src/voting_service.rs',
    symbol: 'VotingService',
    line: 1,
  },
  leaderSchedule: {
    repo: AGAVE_REPO,
    branch: AGAVE_BRANCH,
    commit: AGAVE_COMMIT,
    file: 'sdk/clock/src/lib.rs',
    symbol: 'DEFAULT_TICKS_PER_SLOT',
    line: 1,
  },
  simd0326Votor: {
    repo: SIMD_REPO,
    branch: SIMD_BRANCH,
    commit: SIMD_COMMIT,
    file: 'proposals/0326-alpenglow.md',
    symbol: 'SIMD-0326: Alpenglow (Votor)',
    line: 1,
  },
  simd0326Standstill: {
    repo: SIMD_REPO,
    branch: SIMD_BRANCH,
    commit: SIMD_COMMIT,
    file: 'proposals/0326-alpenglow.md',
    symbol: 'Standstill Recovery & 1.05^n Backoff',
    line: 1,
  },
  simd0326Economics: {
    repo: SIMD_REPO,
    branch: SIMD_BRANCH,
    commit: SIMD_COMMIT,
    file: 'proposals/0326-alpenglow.md',
    symbol: 'Validator Admission Ticket (0.8 SOL/day)',
    line: 1,
  },
} as const satisfies Record<string, ClientReference>;

export const SOLANA_PHASES: readonly ProtocolPhase[] = [
  {
    id: 'shred-stream',
    stepLabel: '01 · DATA PIECES',
    shortLabel: 'Pieces',
    startMs: 0,
    endMs: 1_800,
    realTimeRange: '0ms–90ms',
    plainEnglish:
      'The slot leader packs transactions into slices and encodes each slice into 64 pieces (32 data + 32 recovery).',
  },
  {
    id: 'slice-decode',
    stepLabel: '02 · REBUILD',
    shortLabel: 'Rebuild',
    startMs: 1_800,
    endMs: 3_400,
    realTimeRange: '90ms–170ms',
    plainEnglish:
      'Validators rebuild the full block slice as soon as any 32 of 64 data pieces arrive, without waiting for slow relays.',
  },
  {
    id: 'votor-round1',
    stepLabel: '03 · ROUND 1 VOTE',
    shortLabel: 'R1 Vote',
    startMs: 3_400,
    endMs: 5_400,
    realTimeRange: '170ms–270ms',
    plainEnglish:
      'Validators send off-chain Round 1 votes directly peer-to-peer. At 80%+ stake, the slot reaches instant 1-round finality.',
  },
  {
    id: 'votor-round2',
    stepLabel: '04 · ROUND 2 / FALLBACK',
    shortLabel: 'R2 / FB',
    startMs: 5_400,
    endMs: 7_000,
    realTimeRange: '270ms–350ms',
    plainEnglish:
      'If Round 1 lands at 60%–79%, validators cast a Round 2 final vote (60%+ seals it). Split votes trigger the split-vote fallback.',
  },
  {
    id: 'cert-seal',
    stepLabel: '05 · FINAL PROOF',
    shortLabel: 'Sealed',
    startMs: 7_000,
    endMs: 8_000,
    realTimeRange: '350ms–400ms',
    plainEnglish:
      'A single-packet BLS proof seals the slot, advances the 4-slot leader window, and schedules validator rewards 8 slots later.',
  },
];

export const SOLANA_GUIDE: ProtocolGuideData = {
  title: 'Solana Alpenglow · Votor & Rotor',
  subtitle: 'Instant 1-round finality at 80% stake, 2-round finality at 60%, surviving 20% malicious + 20% offline in 400ms slots.',
  mascotNote:
    'Shiba pup paces each 400ms slot in 20x slow motion (8-second loop), watching 32 of 64 data pieces arrive and cheering when validators seal the slot.',
  whyHeading: 'Why Alpenglow replaces TowerBFT',
  whyBody:
    'TowerBFT needed roughly 12.8 seconds of stacked on-chain vote transactions to reach finality. Alpenglow moves votes off-chain as direct peer-to-peer BLS signatures with a 2,000-validator active cap and a 0.8 SOL/day burned validator fee, cutting finality to ~100–150ms on the 80% fast path and ~150–200ms on the 60% two-round path.',
  clockItems: [
    {
      label: '0ms–170ms · 32 of 64 Pieces Rebuild',
      timing: 'Data Stream',
      detail:
        'Each 4-slot leader window splits blocks into 64 pieces. Any 32 of 64 data pieces are enough to rebuild the block.',
    },
    {
      label: '170ms–270ms · Round 1 Vote (80% / 60%)',
      timing: '250ms target',
      detail:
        'At 80%+ stake, Round 1 votes lock in instant 1-round finality. At 60%–79%, the block moves to Round 2.',
    },
    {
      label: '270ms–350ms · Round 2 or Split Fallback',
      timing: '400ms timeout',
      detail:
        'At 60%+ stake, Round 2 final votes seal the block. Split votes trigger the split-vote fallback at 40% stake.',
    },
    {
      label: '350ms–400ms · Single-Packet Proof & Rewards',
      timing: '4-Slot Window',
      detail:
        'Combined BLS proofs fit in one network packet. If the chain stalls for 10s, timeout backoff grows by 1.05x per window up to 1 hour.',
    },
  ],
  castItems: [
    {
      name: 'Slot Leader (4-slot window)',
      badge: '400ms',
      detail: 'Produces 4 slots in a row, splitting each block slice into 64 pieces so any 32 rebuild it.',
      tone: 'accent',
    },
    {
      name: 'Voting Committee (up to 2,000)',
      badge: 'OFF-CHAIN BLS',
      detail: 'Casts direct peer-to-peer Round 1 votes, Round 2 final votes, skip votes, and fallback votes.',
      tone: 'positive',
    },
    {
      name: 'Fast vs Two-Round Quorum',
      badge: '80% / 60%',
      detail: 'Survives 20% malicious + 20% offline stake (or up to 40% offline with no attackers).',
      tone: 'warning',
    },
    {
      name: 'Stall Watchdog',
      badge: '10s · 1.05x',
      detail: 'If no slot finalizes for 10s, timeout waits grow by 5% each step up to 3,600s until recovery.',
      tone: 'neutral',
    },
  ],
  deepDiveHeading: 'Rollout note: Votor on Turbine first, Rotor next',
  deepDiveBody:
    'Alpenglow rolls out Votor consensus over Solana’s existing Turbine block relay first, while Rotor (the single-hop stake-weighted relay) ships in a follow-up upgrade. In both designs, validators rebuild each block slice as soon as 32 of 64 data pieces arrive, rewards post 8 slots later, and a flat 0.8 SOL/day validator fee replaces per-slot on-chain vote fees.',
  sourceLabel: 'anza-xyz/agave@b9b952e8 · SIMD-0326@1974773f',
  references: [
    SOLANA_REFS.certificateThresholds,
    SOLANA_REFS.fallbackSafety,
    SOLANA_REFS.simd0326Votor,
    SOLANA_REFS.simd0326Economics,
  ],
};

export const SOLANA_SPEC: ProtocolSpecData = {
  chainName: 'Solana',
  forkName: 'Alpenglow (Votor / Rotor)',
  tagline: 'Dual-path 80% one-round / 60% two-round BFT finality with 20+20 fault resilience',
  clientRef: 'anza-xyz/agave@b9b952e8 · SIMD-0326@1974773f',
  cadenceLabel: '400ms slot · 4-slot leader window · 20x slow-mo visualization',
  features: [
    {
      code: 'VOTOR-R1',
      name: '80% Fast Finality (FinalizeFast)',
      summary:
        'When >= 80% of stake casts NotarizationVote in Round 1, Votor emits a FinalizeFast BLS12-381 certificate in ~100-150ms without needing Round 2.',
    },
    {
      code: 'VOTOR-R2',
      name: '60% Slow Finality (Notarize -> Finalize)',
      summary:
        'When 60%-79% notarize in Round 1, validators broadcast Round 2 FinalizationVotes; >= 60% seals Finalize in ~150-200ms.',
    },
    {
      code: 'FALLBACK',
      name: 'SafeToNotar & SafeToSkip Conditions',
      summary:
        'Agave triggers NotarizationFallback at notar >= 40% OR (notar >= 20% and notar + skip >= 60%) up to 4 blocks, and SkipFallback at skip + totalNotar - maxNotar >= 40%.',
    },
    {
      code: 'RESILIENCE',
      name: '20+20 Fault Model & Standstill Backoff',
      summary:
        'Safety holds under <20% Byzantine stake and liveness holds with <=20% additional offline stake (<=40% crash faults). Standstill timeouts scale from 10s by 1.05^n up to 3600s.',
    },
    {
      code: 'ROTOR-RS',
      name: '32-of-64 Reed-Solomon Slice Decoding',
      summary:
        'Blocks stream as slices coded into 64 shreds (32 data + 32 coding). Any 32 shreds rebuild the slice. Note: SIMD-0326 ships Votor on Turbine first; Rotor follows in its own SIMD.',
    },
    {
      code: 'OFF-CHAIN',
      name: '2,000 Cap, Single-UDP BLS Certs & 0.8 SOL/day VAT',
      summary:
        'Off-chain direct P2P votes replace on-chain vote transactions. Active validators are capped at 2,000 for single-UDP BLS certs, pay a 0.8 SOL/day burned VAT, and receive rewards in slot s+8.',
    },
  ],
  notes: [
    {
      code: 'SIMD-0326',
      name: 'Phased Rollout: Turbine First, Rotor Separate SIMD',
      summary:
        'SIMD-0326 activates Votor consensus over Turbine shred propagation first; Rotor’s stake-weighted relay layer is specified and deployed in a separate SIMD.',
    },
    {
      code: 'TIMING',
      name: 'DELTA = 250ms, DELTA_TIMEOUT = 400ms, DELTA_STANDSTILL = 10,000ms',
      summary:
        'Each leader runs NUM_CONSECUTIVE_LEADER_SLOTS = 4 slots at 400ms pacing. Playback runs at 8,000ms per slot (20x slow-mo) so every vote wave is legible.',
    },
  ],
  references: [
    SOLANA_REFS.certificateThresholds,
    SOLANA_REFS.fallbackSafety,
    SOLANA_REFS.simd0326Votor,
    SOLANA_REFS.simd0326Standstill,
    SOLANA_REFS.simd0326Economics,
  ],
};

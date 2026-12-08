import type {
  ChainAccent,
  ProducerColorKey,
  ProtocolGuideData,
  ProtocolSpecData,
} from '../../core/protocol.ts';
import type { ClientReference } from '../../core/types.ts';

export const TEMPO_REPO = 'tempoxyz/tempo';
export const TEMPO_BRANCH = 'main';
export const TEMPO_COMMIT = '8c65c26ff1d81f644c64e25d5dfcb42359ad030b';

export const COMMONWARE_REPO = 'commonwarexyz/monorepo';
export const COMMONWARE_BRANCH = 'main';
export const COMMONWARE_COMMIT = 'cf2677cdea457c79c9534405c210c33368980eac';
export const COMMONWARE_CONSENSUS_VERSION = '2026.11.0';

function createTempoRef(
  file: string,
  symbol: string,
  line?: number,
): ClientReference {
  const base: ClientReference = {
    repo: TEMPO_REPO,
    branch: TEMPO_BRANCH,
    commit: TEMPO_COMMIT,
    file,
    symbol,
  };
  return line === undefined ? base : { ...base, line };
}

function createCommonwareRef(
  file: string,
  symbol: string,
  line?: number,
): ClientReference {
  const base: ClientReference = {
    repo: COMMONWARE_REPO,
    branch: COMMONWARE_BRANCH,
    commit: COMMONWARE_COMMIT,
    file,
    symbol,
  };
  return line === undefined ? base : { ...base, line };
}

export const TEMPO_CHAIN_ID = 'tempo-simplex' as const;
export const TEMPO_MAINNET_CHAIN_ID = 4217;
export const TEMPO_MAINNET_NAME = 'presto' as const;
export const TEMPO_FORK_NAME = 'Tempo Presto · Simplex BFT (T14)' as const;
export const TEMPO_CONSENSUS_NAMESPACE = 'TEMPO' as const;

export const TEMPO_EPOCH_LENGTH = 21_600;
export const TEMPO_MAX_PEERS = 128;

export const DEFAULT_TARGET_BLOCK_TIME_MS = 550;
export const NETWORK_BUDGET_MIN_MS = 50;
export const NETWORK_BUDGET_MAX_MS = 300;

export const LEADER_TIMEOUT_MS = 1_200;
export const CERTIFICATION_TIMEOUT_MS = 2_000;
export const TIMEOUT_RETRY_MS = 10_000;
export const SKIP_TIMEOUT_MS = 11_200;
export const VIEW_RETENTION = 256;
export const BYZANTINE_PEER_BLOCK_HOURS = 4;

export const TEMPO_T1_GENERAL_GAS_LIMIT = 30_000_000;
export const DEFAULT_BLOCK_GAS_LIMIT = 100_000_000;
export const SUBBLOCKS_SHARED_GAS_LIMIT = 0;
export const FEE_TOKEN_SYMBOL = 'PATH_USD' as const;

export const VISUAL_DURATION_MS = 8_000;
export const QUARTER_DURATION_MS = 2_000;

export const TEMPO_ACCENT: ChainAccent = {
  primaryLight: '#DE7368',
  primaryDark: '#F7A69C',
  softLight: '#FDE8E5',
  softDark: '#472524',
};

export interface TempoValidatorConfig {
  readonly id: string;
  readonly index: number;
  readonly name: string;
  readonly roleLabel: string;
  readonly keyShareIndex: number;
  readonly colorKey: ProducerColorKey;
}

export const TEMPO_VALIDATORS: readonly TempoValidatorConfig[] = [
  {
    id: 'presto-finch',
    index: 0,
    name: 'PrestoFinch',
    roleLabel: 'BLS12-381 #1',
    keyShareIndex: 1,
    colorKey: 'coral',
  },
  {
    id: 'vrf-chorus',
    index: 1,
    name: 'VrfChorus',
    roleLabel: 'BLS12-381 #2',
    keyShareIndex: 2,
    colorKey: 'amber',
  },
  {
    id: 'path-usd',
    index: 2,
    name: 'PathUsd',
    roleLabel: 'BLS12-381 #3',
    keyShareIndex: 3,
    colorKey: 'mint',
  },
  {
    id: 'simplex-one',
    index: 3,
    name: 'SimplexOne',
    roleLabel: 'BLS12-381 #4',
    keyShareIndex: 4,
    colorKey: 'slate',
  },
];

export const COMMITTEE_SIZE = TEMPO_VALIDATORS.length;

export const TEMPO_REFS = {
  n3f1Quorum: createCommonwareRef(
    'utils/src/faults.rs',
    'N3f1::quorum',
    58,
  ),
  simplexProtocol: createCommonwareRef(
    'consensus/src/simplex/mod.rs',
    'simplex',
  ),
  voterRoundSafety: createCommonwareRef(
    'consensus/src/simplex/actors/voter/round.rs',
    'Round',
    16,
  ),
  simplexFaultProofs: createCommonwareRef(
    'consensus/src/simplex/types.rs',
    'ConflictingNotarize / ConflictingFinalize / NullifyFinalize',
  ),
  vrfElector: createCommonwareRef(
    'consensus/src/simplex/elector.rs',
    'elector::Random<Sha256>',
  ),
  blsThresholdVrf: createCommonwareRef(
    'cryptography/src/bls12381/primitives/variant.rs',
    'bls12381_threshold::vrf::Scheme (MinSig)',
  ),
  tempoMainnetSpec: createTempoRef(
    'crates/chainspec/src/spec.rs',
    'PRESTO (chain_id=4217, epoch_length=21600)',
  ),
  tempoConsensusConfig: createTempoRef(
    'bin/tempo/src/consensus/mod.rs',
    'DEFAULT_TARGET_BLOCK_TIME / simplex timeouts',
  ),
  deferredVerification: createTempoRef(
    'crates/consensus/src/lib.rs',
    'VerificationMode::Deferred (T14)',
  ),
  onchainDkg: createTempoRef(
    'crates/dkg/src/lib.rs',
    'EpochPhase::Early / OnchainDkgOutcome',
  ),
  paymentLaneGas: createTempoRef(
    'crates/chainspec/src/hardfork.rs',
    'TEMPO_T1_GENERAL_GAS_LIMIT (30_000_000)',
  ),
  subblocksT4Disabled: createTempoRef(
    'crates/chainspec/src/hardfork.rs',
    'T4 shared_gas_limit = 0 (subblocks 0x5b disabled)',
  ),
} as const;

export const TEMPO_GUIDE: ProtocolGuideData = {
  title: 'Tempo Simplex BFT in 550ms Views',
  subtitle:
    '3-hop single-slot finality with BLS12-381 threshold VRF, deferred certification, and TIP-20 payment lanes',
  mascotNote:
    'Tempo has no official mascot, so nodnod uses a custom pastel coral songbird/finch avatar to chirp through 550ms Simplex views in 8-second slow motion.',
  whyHeading: 'Why Simplex achieves 3-hop single-slot finality safely',
  whyBody:
    'Every view elects a fresh leader via BLS12-381 threshold VRF (elector::Random<Sha256>). Hop 1 proposes a block, Hop 2 gathers >= 2f+1 Notarize votes into a Notarization certificate and runs T14 deferred certify(c), and Hop 3 gathers >= 2f+1 Finalize votes for irreversible finality that also recursively finalizes any unfinalized ancestors. An honest validator never casts both Nullify(v) and Finalize(c, v), guaranteeing safety across timeout races.',
  clockItems: [
    {
      label: 'Hop 1 · VRF Propose & Lanes',
      timing: '0ms–140ms',
      detail:
        'BLS12-381 threshold VRF selects the view leader. The leader packs TIP-20 stablecoin payments alongside general EVM tx capped at 30M gas and broadcasts Notarize(Proposal).',
    },
    {
      label: 'Hop 2 · Notarize & T14 Certify',
      timing: '140ms–275ms',
      detail:
        'Validators verify parent certificates and cast Notarize(c, v). Reaching N3f1 quorum (n - floor((n-1)/3), 3 of 4) forms a Notarization cert and triggers T14 VerificationMode::Deferred certify(c).',
    },
    {
      label: 'Hop 3 · Finalize or Nullify',
      timing: '275ms–415ms',
      detail:
        'Honest validators advance to view v+1 and cast Finalize(c, v) only if they have not cast Nullify(v) and observed zero equivocation. Stalled views time out at 1200ms (leader) or 2000ms (cert) to cast Nullify(v).',
    },
    {
      label: 'Commit · Single-Slot Finality',
      timing: '415ms–550ms',
      detail:
        'Reaching quorum Finalize votes seals a Finalization certificate in 550ms (50–300ms network budget) and recursively finalizes any notarized ancestor chain.',
    },
  ],
  castItems: [
    {
      name: 'PrestoFinch & Committee',
      badge: 'BLS12-381 VRF',
      detail:
        'Custom nodnod coral finch validators hold MinSig BLS12-381 threshold shares under namespace b"TEMPO" (up to 128 peers) refreshed every 21,600-block epoch via on-chain Feldman-Desmedt DKG.',
      tone: 'accent',
    },
    {
      name: 'N3f1 Quorum Gate',
      badge: 'n - floor((n-1)/3)',
      detail:
        'Simplex requires >= 2f+1 signatures (3 of 4, 5 of 7, 7 of 10) for Notarization, Finalization, and Nullification certificates.',
      tone: 'positive',
    },
    {
      name: 'Safety Invariant Guard',
      badge: 'NO NULLIFY+FINALIZE',
      detail:
        'Honest validators refuse Finalize(c, v) after casting Nullify(v) or spotting equivocation. Byzantine proofs (ConflictingNotarize, ConflictingFinalize, NullifyFinalize) block peers for 4 hours.',
      tone: 'warning',
    },
    {
      name: 'TIP-20 Payment Lanes',
      badge: '30M GENERAL CAP',
      detail:
        'TEMPO_T1_GENERAL_GAS_LIMIT caps general EVM gas at 30M so remaining block gas stays reserved for TIP-20 stablecoin payments priced in PATH_USD attodollars.',
      tone: 'positive',
    },
  ],
  deepDiveHeading: 'On-Chain Feldman-Desmedt DKG & T14 Deferred Verification',
  deepDiveBody:
    'During EpochPhase::Early, dealers embed Feldman-Desmedt BLS12-381 DKG logs in block extra_data so the next committee derives an OnchainDkgOutcome deterministically at the 21,600-block (~3.3h) boundary. Meanwhile, T14 VerificationMode::Deferred validates payload execution during certify(c) on notarization, keeping the 550ms critical path lean.',
  sourceLabel: `tempoxyz/tempo @ ${TEMPO_COMMIT.slice(0, 8)} · commonware @ ${COMMONWARE_COMMIT.slice(0, 8)}`,
  references: [
    TEMPO_REFS.simplexProtocol,
    TEMPO_REFS.voterRoundSafety,
    TEMPO_REFS.n3f1Quorum,
    TEMPO_REFS.onchainDkg,
    TEMPO_REFS.paymentLaneGas,
  ],
};

export const TEMPO_SPEC: ProtocolSpecData = {
  chainName: 'Tempo',
  forkName: TEMPO_FORK_NAME,
  tagline:
    'Commonware Simplex 3-hop single-slot finality with BLS12-381 threshold VRF and TIP-20 payment lanes',
  clientRef: `${TEMPO_REPO} @ ${TEMPO_COMMIT.slice(0, 8)} · ${COMMONWARE_REPO} @ ${COMMONWARE_COMMIT.slice(0, 8)} (commonware-consensus ${COMMONWARE_CONSENSUS_VERSION})`,
  cadenceLabel: `${DEFAULT_TARGET_BLOCK_TIME_MS}ms target · ${LEADER_TIMEOUT_MS}ms leader / ${CERTIFICATION_TIMEOUT_MS}ms cert / ${SKIP_TIMEOUT_MS}ms skip · Chain ID ${TEMPO_MAINNET_CHAIN_ID}`,
  features: [
    {
      code: '3-HOP',
      name: 'Simplex Single-Slot Finality (550ms)',
      summary:
        'Notarize -> Notarization + T14 Deferred certify(c) -> Finalize -> Finalization cert finalizes each view in 3 hops (50–300ms network budget) and recursively finalizes unfinalized ancestors.',
    },
    {
      code: 'N3f1',
      name: 'Threshold Quorum & BLS12-381 VRF',
      summary:
        'quorum(n) = n - floor((n - 1) / 3) (n=4->3, n=7->5, n=10->7). Leaders rotate via elector::Random<Sha256> seeded by prior view bls12381_threshold::vrf::Scheme (MinSig).',
    },
    {
      code: 'SAFETY',
      name: 'Nullify vs Finalize Exclusion & 4h Fault Ban',
      summary:
        'Honest validators never sign both Nullify(v) and Finalize(c, v). ConflictingNotarize, ConflictingFinalize, and NullifyFinalize proofs block Byzantine peers for 4 hours.',
    },
    {
      code: 'DKG',
      name: 'On-Chain Feldman-Desmedt BLS12-381 DKG',
      summary:
        'EpochPhase::Early dealer transcripts in block extra_data produce OnchainDkgOutcome at each 21,600-block (~3.3h) epoch boundary under namespace b"TEMPO".',
    },
    {
      code: 'TIP-20',
      name: 'Payment Lanes & Stablecoin Gas',
      summary:
        'TEMPO_T1_GENERAL_GAS_LIMIT = 30,000,000 reserves remaining block gas exclusively for TIP-20 stablecoin payments priced in PATH_USD attodollars.',
    },
  ],
  notes: [
    {
      code: 'TIMERS',
      name: 'Simplex Startup Invariants',
      summary:
        'leader_timeout = 1200ms, certification_timeout = 2000ms, timeout_retry = 10,000ms, skip.timeout = 11,200ms, view_retention = 256. Requires 0 < leader < cert < skip and 0 < retry < skip.',
    },
    {
      code: 'T14',
      name: 'VerificationMode::Deferred',
      summary:
        'Payload execution verification runs during certify(c) once Notarization forms, rather than stalling Hop 1 gossip.',
    },
    {
      code: 'T4 NOTE',
      name: 'Subblocks (0x5b) Disabled on Mainnet',
      summary:
        'Hardfork T4 set shared_gas_limit = 0, disabling subblocks (0x5b). Active Tempo Presto mainnet relies on TIP-20 payment lanes instead.',
    },
    {
      code: 'PRESTO',
      name: 'Mainnet Identity & Peer Limit',
      summary:
        'Presto mainnet uses Chain ID 4217, epochLength = 21,600 blocks, consensus namespace b"TEMPO", and max peers = 128.',
    },
  ],
  references: [
    TEMPO_REFS.tempoMainnetSpec,
    TEMPO_REFS.tempoConsensusConfig,
    TEMPO_REFS.n3f1Quorum,
    TEMPO_REFS.simplexProtocol,
    TEMPO_REFS.voterRoundSafety,
    TEMPO_REFS.simplexFaultProofs,
    TEMPO_REFS.vrfElector,
    TEMPO_REFS.blsThresholdVrf,
    TEMPO_REFS.deferredVerification,
    TEMPO_REFS.onchainDkg,
    TEMPO_REFS.paymentLaneGas,
    TEMPO_REFS.subblocksT4Disabled,
  ],
};

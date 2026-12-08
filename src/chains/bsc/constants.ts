import type {
  ChainAccent,
  LiveChainId,
  MascotSpecies,
  ProducerColorKey,
  ProtocolPhase,
} from '../../core/protocol.ts';
import type { ClientReference } from '../../core/types.ts';

export const BSC_CHAIN_ID: LiveChainId = 'bsc-parlia';
export const BSC_MAINNET_CHAIN_ID = 56;
export const BSC_CHAIN_NAME = 'BNB Smart Chain';
export const BSC_SHORT_NAME = 'BSC Parlia';
export const BSC_FORK_NAME = 'Fermi (BEP-590)';
export const BSC_MASCOT_SPECIES: MascotSpecies = 'bunny';

export const BSC_ACCENT: ChainAccent = {
  primaryLight: '#CFA027',
  primaryDark: '#F5D678',
  softLight: '#FCF4D6',
  softDark: '#423819',
};

export const FERMI_BLOCK_INTERVAL_MS = 450;
export const MAXWELL_EPOCH_LENGTH = 1000;
export const FERMI_TURN_LENGTH = 16;
export const CABINET_VALIDATOR_COUNT = 21;
export const ELECTED_VALIDATOR_COUNT = 45;
export const K_ANCESTOR_GENERATION_DEPTH = 3;
export const DIFF_INTURN = 2 as const;
export const DIFF_NOTURN = 1 as const;
export const LORENTZ_INITIAL_BACKOFF_MS = 2000;
export const WIGGLE_TIME_MS = 1000;
export const VISUAL_CYCLE_MS = 8000;
export const BSC_MINER_HISTORY_CHECK_LEN =
  (Math.floor(CABINET_VALIDATOR_COUNT / 2) + 1) * FERMI_TURN_LENGTH - 1;

export const BSC_INITIAL_BLOCK_NUMBER = 48_999_995;
export const BSC_INITIAL_TD = 97_999_990;

export interface CabinetValidatorProfile {
  readonly id: string;
  readonly name: string;
  readonly cabinetIndex: number;
  readonly address: string;
  readonly colorKey: ProducerColorKey;
  readonly roleLabel: string;
  readonly blsKeyPrefix: string;
}

export const CABINET_VALIDATORS: readonly CabinetValidatorProfile[] = [
  {
    id: 'bsc-val-pancakebun',
    name: 'PancakeBun',
    cabinetIndex: 0,
    address: '0x7a12...b01a',
    colorKey: 'amber',
    roleLabel: 'Cabinet #01',
    blsKeyPrefix: '0xa901',
  },
  {
    id: 'bsc-val-fermicab',
    name: 'FermiCab',
    cabinetIndex: 1,
    address: '0x4f88...c02b',
    colorKey: 'coral',
    roleLabel: 'Cabinet #02',
    blsKeyPrefix: '0xb412',
  },
  {
    id: 'bsc-val-parliagold',
    name: 'ParliaGold',
    cabinetIndex: 2,
    address: '0x91de...d03c',
    colorKey: 'mint',
    roleLabel: 'Cabinet #03',
    blsKeyPrefix: '0xc723',
  },
  {
    id: 'bsc-val-maxwellhop',
    name: 'MaxwellHop',
    cabinetIndex: 3,
    address: '0x33ce...e04d',
    colorKey: 'slate',
    roleLabel: 'Cabinet #04',
    blsKeyPrefix: '0xd934',
  },
];

const BSC_REPO = 'bnb-chain/bsc';
const BSC_BRANCH = 'master';
const BSC_COMMIT = '64c544ee39151a0cee0130b13ec6a76d2102c711';

export const BSC_REFS = {
  difficultyWeights: {
    repo: BSC_REPO,
    branch: BSC_BRANCH,
    commit: BSC_COMMIT,
    file: 'consensus/parlia/parlia.go',
    symbol: 'diffInTurn / diffNoTurn',
    line: 76,
  },
  fastFinalityQuorumVerify: {
    repo: BSC_REPO,
    branch: BSC_BRANCH,
    commit: BSC_COMMIT,
    file: 'consensus/parlia/parlia.go',
    symbol: 'verifyVoteAttestation',
    line: 561,
  },
  fastFinalityAssemble: {
    repo: BSC_REPO,
    branch: BSC_BRANCH,
    commit: BSC_COMMIT,
    file: 'consensus/parlia/parlia.go',
    symbol: 'assembleVoteAttestation',
    line: 1072,
  },
  fastFinalityJustify: {
    repo: BSC_REPO,
    branch: BSC_BRANCH,
    commit: BSC_COMMIT,
    file: 'consensus/parlia/parlia.go',
    symbol: 'updateFinalizedBlock / kAncestorGenerationDepth',
    line: 2280,
  },
  wiggleBackoff: {
    repo: BSC_REPO,
    branch: BSC_BRANCH,
    commit: BSC_COMMIT,
    file: 'consensus/parlia/parlia.go',
    symbol: 'backOffTime',
    line: 2314,
  },
  forkChoiceFastFinality: {
    repo: BSC_REPO,
    branch: BSC_BRANCH,
    commit: BSC_COMMIT,
    file: 'core/forkchoice.go',
    symbol: 'ReorgNeededWithFastFinality',
    line: 129,
  },
  voteManagerRules: {
    repo: BSC_REPO,
    branch: BSC_BRANCH,
    commit: BSC_COMMIT,
    file: 'core/vote/vote_manager.go',
    symbol: 'VoteManager.UnderRules',
    line: 251,
  },
} as const satisfies Record<string, ClientReference>;

export const BSC_PHASES: readonly ProtocolPhase[] = [
  {
    id: 'turn-seal',
    stepLabel: 'Step 1',
    shortLabel: 'Turn & Seal',
    startMs: 0,
    endMs: 1800,
    realTimeRange: '0ms -> 150ms',
    plainEnglish:
      'The scheduled Cabinet validator seals a Fermi block with DIFF_INTURN = 2, or a backup waits out Lorentz wiggle backoff for DIFF_NOTURN = 1.',
  },
  {
    id: 'bls-vote-pool',
    stepLabel: 'Step 2',
    shortLabel: 'BLS VotePool',
    startMs: 1800,
    endMs: 4200,
    realTimeRange: '150ms -> 310ms',
    plainEnglish:
      '21 active Cabinet validators broadcast BLS fast-finality votes into the VotePool until at least 14 of 21 sign the target block.',
  },
  {
    id: 'attestation-justify',
    stepLabel: 'Step 3',
    shortLabel: 'Justify & Fork',
    startMs: 4200,
    endMs: 6400,
    realTimeRange: '310ms -> 410ms',
    plainEnglish:
      'The next header embeds the VoteAttestation within BEP-590 depth <= 3, justifying target T and letting ReorgNeededWithFastFinality prefer higher justified height over raw TD.',
  },
  {
    id: 'finalize-commit',
    stepLabel: 'Step 4',
    shortLabel: 'Finalize & Turn',
    startMs: 6400,
    endMs: 8000,
    realTimeRange: '410ms -> 450ms',
    plainEnglish:
      'Two consecutive justified blocks (source + 1 === target) finalize source in ~900ms, pruning Recents up to latestFinalizedBlockNumber and advancing the 16-block turn.',
  },
];

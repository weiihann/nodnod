import type {
  ChainAccent,
  ProducerColorKey,
  ProtocolGuideData,
  ProtocolSpecData,
} from '../../core/protocol.ts';
import type { ClientReference } from '../../core/types.ts';

export const MONAD_REPO = 'category-labs/monad-bft';
export const MONAD_BRANCH = 'master';
export const MONAD_COMMIT = 'd008766007e5e8e5560ccad9e1831ad2b8ce369c';

function createMonadRef(
  file: string,
  symbol: string,
  line?: number,
): ClientReference {
  const base: ClientReference = {
    repo: MONAD_REPO,
    branch: MONAD_BRANCH,
    commit: MONAD_COMMIT,
    file,
    symbol,
  };
  return line === undefined ? base : { ...base, line };
}

export const MONAD_CHAIN_ID = 'monad-bft' as const;
export const MONAD_MAINNET_CHAIN_ID = 143;
export const MONAD_FORK_NAME = 'MonadBFT · V_0_12_0' as const;

export const EPOCH_LENGTH = 50_000;
export const EPOCH_START_DELAY = 5_000;
export const MAX_VALIDATOR_SET_SIZE = 300;

export const VOTE_PACE_MS = 300;
export const DELTA_MS = 100;
export const LOCAL_PROCESSING_MS = 100;
export const ROUND_TIMEOUT_MS = 3 * DELTA_MS + VOTE_PACE_MS + LOCAL_PROCESSING_MS;

export const PROPOSAL_TX_LIMIT = 3_750;
export const PROPOSAL_GAS_LIMIT = 150_000_000;
export const PROPOSAL_BYTE_LIMIT = 1_500_000;

export const RAPTORCAST_REDUNDANCY = 2.5;
export const RAPTORCAST_HOPS = 2;
export const EXECUTION_DELAY = 3;

export const VISUAL_DURATION_MS = 8_000;
export const QUARTER_DURATION_MS = 2_000;

export const MONAD_ACCENT: ChainAccent = {
  primaryLight: '#6F4FD1',
  primaryDark: '#C4A8FF',
  softLight: '#ECE5FE',
  softDark: '#2E264F',
};

export interface MonadValidatorConfig {
  readonly id: string;
  readonly index: number;
  readonly name: string;
  readonly roleLabel: string;
  readonly stake: number;
  readonly colorKey: ProducerColorKey;
}

export const MONAD_VALIDATORS: readonly MonadValidatorConfig[] = [
  {
    id: 'molandak',
    index: 0,
    name: 'Molandak',
    roleLabel: '30% stake',
    stake: 30,
    colorKey: 'coral',
  },
  {
    id: 'chog',
    index: 1,
    name: 'Chog',
    roleLabel: '26% stake',
    stake: 26,
    colorKey: 'amber',
  },
  {
    id: 'moyaki',
    index: 2,
    name: 'Moyaki',
    roleLabel: '24% stake',
    stake: 24,
    colorKey: 'mint',
  },
  {
    id: 'salmonad',
    index: 3,
    name: 'Salmonad',
    roleLabel: '20% stake',
    stake: 20,
    colorKey: 'slate',
  },
];

export const TOTAL_VALIDATOR_STAKE = MONAD_VALIDATORS.reduce(
  (sum, validator) => sum + validator.stake,
  0,
);

export const MONAD_REFS = {
  chainParamsLatest: createMonadRef(
    'monad-chain-config/src/revision.rs',
    'CHAIN_PARAMS_LATEST',
  ),
  mainnetChainId: createMonadRef(
    'monad-chain-config/src/lib.rs',
    'MONAD_MAINNET_CHAIN_ID',
  ),
  superMajorityVotes: createMonadRef(
    'monad-validator/src/validator_set.rs',
    'ValidatorSet::has_super_majority_votes',
  ),
  honestVote: createMonadRef(
    'monad-validator/src/validator_set.rs',
    'ValidatorSet::has_honest_vote',
  ),
  roundTimer: createMonadRef(
    'monad-consensus/src/pacemaker.rs',
    'Pacemaker::get_round_timer',
  ),
  remoteTimeout: createMonadRef(
    'monad-consensus/src/pacemaker.rs',
    'Pacemaker::process_remote_timeout',
  ),
  committableId: createMonadRef(
    'monad-consensus-types/src/quorum_certificate.rs',
    'QuorumCertificate::get_committable_id',
    102,
  ),
  highExtendRank: createMonadRef(
    'monad-consensus-types/src/timeout.rs',
    'HighExtendRank',
    312,
  ),
  safetyNoEndorse: createMonadRef(
    'monad-consensus/src/validation/safety.rs',
    'Safety::no_endorse',
  ),
  raptorCastPartition: createMonadRef(
    'monad-raptorcast/src/lib.rs',
    'StakePartition',
  ),
  executionDelay: createMonadRef(
    'monad-node/src/main.rs',
    'EXECUTION_DELAY',
    115,
  ),
  weightedRoundRobin: createMonadRef(
    'monad-validator/src/weighted_round_robin.rs',
    'WeightedRoundRobin',
  ),
} as const;

export const MONAD_GUIDE: ProtocolGuideData = {
  title: 'MonadBFT in 300ms Rounds',
  subtitle: 'Tail-fork-resistant 2-chain BFT with RaptorCast and deferred execution',
  mascotNote:
    'Molandak rolls through 300ms consensus rounds in 8-second slow motion so you can watch RaptorCast chunks, quorum certificates, and 2-chain finality unfold.',
  whyHeading: 'Why MonadBFT prevents tail-forking',
  whyBody:
    'Classic pipelined HotStuff lets a faulty next leader drop a valid uncommitted block by triggering a timeout. MonadBFT embeds each validator highest seen tip inside timeout messages. The Timeout Certificate (TC) ranks HighExtend entries and forces the next leader to re-propose a surviving Tip unless > 2/3 of stake signs a NoEndorsementCertificate (NEC).',
  clockItems: [
    {
      label: 'Q1 · Propose & RaptorCast',
      timing: '0ms–75ms',
      detail:
        'The WeightedRoundRobin leader erasure-codes up to 3,750 tx (150M gas, 1.5MB) at 2.5x Raptor10 redundancy and blasts 2-hop stake-partitioned chunks.',
    },
    {
      label: 'Q2 · Vote / Timeout Watch',
      timing: '75ms–150ms',
      detail:
        'Validators verify the parent QC and vote toward the next leader. If the leader stalls, > 1/3 remote timeouts trigger Pacemaker amplification.',
    },
    {
      label: 'Q3 · QC / TC / NEC Seal',
      timing: '150ms–225ms',
      detail:
        'Crossing > 2/3 stake (> 66%) seals a Quorum Certificate (QC), a Timeout Certificate (TC at 700ms), or a NoEndorsementCertificate (NEC).',
    },
    {
      label: 'Q4 · 2-Chain Commit & Exec',
      timing: '225ms–300ms',
      detail:
        'Two consecutive QCs (qc.round == parent_qc.round + 1) finalize B(r-1) in ~600ms while execution commits delayed state roots for seq_num - 3.',
    },
  ],
  castItems: [
    {
      name: 'Molandak & Validators',
      badge: 'WEIGHTED RR',
      detail:
        'ChaCha20Rng seeded by round rotates block proposers across up to 300 stake-weighted validators.',
      tone: 'accent',
    },
    {
      name: 'RaptorCast Relay',
      badge: '2.5x RAPTOR10',
      detail:
        'Two-hop StakePartition broadcast delivers erasure-coded chunks proportional to stake so any single bottleneck never stalls a 300ms round.',
      tone: 'positive',
    },
    {
      name: 'Pacemaker & HighExtend',
      badge: '700ms TIMER',
      detail:
        'Round timer equals 3*delta + vote_pace + local_processing (700ms). Remote > 1/3 timeouts amplify into a > 2/3 TC carrying the highest HighExtend.',
      tone: 'warning',
    },
    {
      name: 'NoEndorsement Safety',
      badge: '> 2/3 NEC',
      detail:
        'When a TC points to an unavailable Tip, validators lock Safety::no_endorse and sign NEC so the next leader can safely propose fresh.',
      tone: 'danger',
    },
  ],
  deepDiveHeading: 'Asynchronous Execution (EXECUTION_DELAY = 3)',
  deepDiveBody:
    'Consensus orders transactions without waiting for EVM execution. Each block carries delayed_execution_results committing the state root from seq_num - 3, giving nodes the full pipelined budget to execute blocks asynchronously.',
  sourceLabel: `category-labs/monad-bft @ ${MONAD_COMMIT.slice(0, 8)}`,
  references: [
    MONAD_REFS.committableId,
    MONAD_REFS.highExtendRank,
    MONAD_REFS.roundTimer,
    MONAD_REFS.superMajorityVotes,
    MONAD_REFS.executionDelay,
  ],
};

export const MONAD_SPEC: ProtocolSpecData = {
  chainName: 'Monad',
  forkName: MONAD_FORK_NAME,
  tagline: 'Tail-fork-resistant 2-chain BFT with RaptorCast and deferred execution',
  clientRef: `${MONAD_REPO} (${MONAD_BRANCH} @ ${MONAD_COMMIT.slice(0, 8)})`,
  cadenceLabel: `${VOTE_PACE_MS}ms vote_pace · ${ROUND_TIMEOUT_MS}ms timeout · Chain ID ${MONAD_MAINNET_CHAIN_ID}`,
  features: [
    {
      code: 'V_0_12_0',
      name: '300ms Vote Pace & 700ms Pacemaker',
      summary:
        'vote_pace = 300ms (3,750 tx, 150M gas, 1.5MB), delta = 100ms, local_processing = 100ms -> 3*delta + vote_pace + local_processing = 700ms.',
    },
    {
      code: '2-CHAIN',
      name: 'Consecutive QC Commit Rule',
      summary:
        'QuorumCertificate::get_committable_id commits B(r) only when qc.round == parent_qc.round + 1 (~600ms finality). Non-consecutive rounds pause finality.',
    },
    {
      code: 'TAIL-FORK',
      name: 'HighExtendRank Re-Proposal & NEC',
      summary:
        'TC picks highest HighExtend (QC beats Tip on equal round). Leaders re-propose coherent Tips or gather > 2/3 NEC via RoundRecoveryMessage.',
    },
    {
      code: 'RAPTOR10',
      name: '2-Hop Stake-Weighted RaptorCast',
      summary:
        '2.5x erasure-coded chunks fan out through StakePartition first-hop relays so large blocks propagate within one delta.',
    },
    {
      code: 'ASYNC-3',
      name: 'Deferred Execution (seq_num - 3)',
      summary:
        'EXECUTION_DELAY = 3 decouples block ordering from EVM execution via delayed_execution_results.',
    },
  ],
  notes: [
    {
      code: '> 2/3',
      name: 'Supermajority Quorum',
      summary:
        'has_super_majority_votes requires voter_stake >= floor(2 * total / 3) + 1 (67 of 100) for QC, TC, and NEC.',
    },
    {
      code: '> 1/3',
      name: 'Honest Amplification',
      summary:
        'has_honest_vote requires voter_stake >= floor(total / 3) + 1 (34 of 100) to trigger PhaseHonest::Zero -> One timeout amplification.',
    },
    {
      code: 'EPOCH',
      name: 'Mainnet Epoch & Validator Cap',
      summary:
        'Chain ID 143, epoch_length = 50,000 rounds, epoch_start_delay = 5,000 rounds, MAX_VALIDATOR_SET_SIZE = 300.',
    },
    {
      code: 'FAST-VOTE',
      name: 'Post-Timeout Vote Pace Skip',
      summary:
        'When parent_block_round + 1 != proposal_round after a timeout, validators skip waiting for vote_pace to recover liveness rapidly.',
    },
  ],
  references: [
    MONAD_REFS.chainParamsLatest,
    MONAD_REFS.superMajorityVotes,
    MONAD_REFS.honestVote,
    MONAD_REFS.roundTimer,
    MONAD_REFS.remoteTimeout,
    MONAD_REFS.committableId,
    MONAD_REFS.highExtendRank,
    MONAD_REFS.safetyNoEndorse,
    MONAD_REFS.raptorCastPartition,
    MONAD_REFS.executionDelay,
    MONAD_REFS.weightedRoundRobin,
  ],
};

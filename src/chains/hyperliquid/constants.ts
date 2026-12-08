import type {
  ChainAccent,
  ProducerColorKey,
  ProtocolGuideData,
  ProtocolSpecData,
} from '../../core/protocol.ts';
import type { ClientReference } from '../../core/types.ts';

export const HYPERLIQUID_NODE_REPO = 'hyperliquid-dex/node';
export const HYPERLIQUID_NODE_BRANCH = 'binary-release';
export const HYPERLIQUID_NODE_BUILD = '5f658a69e4ac59ec37afaf9453032d6a084aa165';

export const HYPERLIQUID_DOCS_REPO = 'hyperliquid.gitbook.io/hyperliquid-docs';
export const HYPERLIQUID_DOCS_BRANCH = 'mainnet';
export const HYPERLIQUID_DOCS_REVISION = 'official-docs';

function createNodeSymbolRef(file: string, symbol: string): ClientReference {
  return {
    repo: HYPERLIQUID_NODE_REPO,
    branch: HYPERLIQUID_NODE_BRANCH,
    commit: HYPERLIQUID_NODE_BUILD,
    file,
    symbol,
  };
}

function createDocsRef(file: string, symbol: string): ClientReference {
  return {
    repo: HYPERLIQUID_DOCS_REPO,
    branch: HYPERLIQUID_DOCS_BRANCH,
    commit: HYPERLIQUID_DOCS_REVISION,
    file,
    symbol,
  };
}

export const HYPERLIQUID_CHAIN_ID = 'hyperliquid-bft' as const;
export const HYPERLIQUID_FORK_NAME = 'HyperBFT · HotStuff-2' as const;

export const ACTIVE_VALIDATOR_SET_SIZE = 27;
export const SELF_DELEGATION_HYPE = 10_000;
export const SELF_DELEGATION_LOCK_DAYS = 365;

export const EPOCH_ROUNDS = 100_000;
export const EPOCH_APPROX_MINUTES = 90;
export const AVG_ROUND_MS = 54;
export const MEDIAN_E2E_LATENCY_MS = 200;
export const P99_E2E_LATENCY_MS = 900;
export const PEAK_ORDERS_PER_SEC = 200_000;

export const ILLUSTRATIVE_RTT_MS = 18;
export const ILLUSTRATIVE_SPIKE_RTT_MS = 83.33;
export const ILLUSTRATIVE_TIMEOUT_MS = 350;
export const RESPONSIVE_RTT_MULTIPLIER = 3;

export const HYPEREVM_SMALL_BLOCK_MS = 1_000;
export const HYPEREVM_SMALL_BLOCK_GAS = 3_000_000;
export const HYPEREVM_BIG_BLOCK_MS = 60_000;
export const HYPEREVM_BIG_BLOCK_GAS = 30_000_000;

export const VISUAL_DURATION_MS = 8_000;
export const QUARTER_DURATION_MS = 2_000;

export const HYPERLIQUID_ACCENT: ChainAccent = {
  primaryLight: '#2FA89B',
  primaryDark: '#7AE6D8',
  softLight: '#DCF5F1',
  softDark: '#173A38',
};

export interface HyperliquidValidatorConfig {
  readonly id: string;
  readonly index: number;
  readonly name: string;
  readonly roleLabel: string;
  readonly stake: number;
  readonly baseLatencyMs: number;
  readonly colorKey: ProducerColorKey;
}

export const HYPERLIQUID_VALIDATORS: readonly HyperliquidValidatorConfig[] = [
  {
    id: 'purr-core',
    index: 0,
    name: 'PurrCore',
    roleLabel: '31% HYPE',
    stake: 31,
    baseLatencyMs: 16,
    colorKey: 'mint',
  },
  {
    id: 'hype-val',
    index: 1,
    name: 'HypeVal',
    roleLabel: '27% HYPE',
    stake: 27,
    baseLatencyMs: 18,
    colorKey: 'coral',
  },
  {
    id: 'clob-node',
    index: 2,
    name: 'ClobNode',
    roleLabel: '23% HYPE',
    stake: 23,
    baseLatencyMs: 19,
    colorKey: 'amber',
  },
  {
    id: 'mint-guard',
    index: 3,
    name: 'MintGuard',
    roleLabel: '19% HYPE',
    stake: 19,
    baseLatencyMs: 21,
    colorKey: 'slate',
  },
];

export const TOTAL_VALIDATOR_STAKE = HYPERLIQUID_VALIDATORS.reduce(
  (sum, validator) => sum + validator.stake,
  0,
);

export const HYPERLIQUID_REFS = {
  twoChainCommit: createNodeSymbolRef(
    'hl-node (binary-observed)',
    'CertifiedTwoChainCommit',
  ),
  blockPropose: createNodeSymbolRef(
    'hl-node (binary-observed)',
    'BlockPropose',
  ),
  blockVote: createNodeSymbolRef('hl-node (binary-observed)', 'BlockVote'),
  quorumCert: createNodeSymbolRef('hl-node (binary-observed)', 'Qc'),
  childQcProof: createNodeSymbolRef(
    'hl-node (binary-observed)',
    'ChildQcCommitProof',
  ),
  grandchildQcProof: createNodeSymbolRef(
    'hl-node (binary-observed)',
    'GrandchildQcCommitProof',
  ),
  timeoutCert: createNodeSymbolRef('hl-node (binary-observed)', 'Tc'),
  heartbeat: createNodeSymbolRef(
    'hl-node (binary-observed)',
    'Heartbeat / HeartbeatAck',
  ),
  latencyEma: createNodeSymbolRef(
    'hl-node (binary-observed)',
    'validator_latency_ema',
  ),
  appHashVote: createNodeSymbolRef(
    'hl-node (binary-observed)',
    'VoteAppHashAction / LtHash',
  ),
  hyperBftDocs: createDocsRef(
    'hypercore/hyperbft',
    'Optimistic Responsiveness · 200k orders/sec · 0.2s median',
  ),
  validatorsDocs: createDocsRef(
    'validators/overview',
    '27 active validators · 10,000 HYPE · > 2/3 jail (no auto-slash)',
  ),
  hyperEvmDualDocs: createDocsRef(
    'for-developers/hyperevm/dual-block-architecture',
    'Small (1s / 3M gas) & Big (60s / 30M gas, usingBigBlocks)',
  ),
} as const;

export const HYPERLIQUID_GUIDE: ProtocolGuideData = {
  title: 'HyperBFT in ~54ms Responsive Rounds',
  subtitle:
    'Optimistically responsive 2-chain HotStuff powering unified HyperCore CLOB + HyperEVM',
  mascotNote:
    'Purr (the bright mint-eyed Hyperliquid cat) pads through ~54ms optimistic consensus rounds in 8-second slow motion so you can trace ChildQc -> GrandchildQc commits, CLOB matching, and dual HyperEVM blocks.',
  whyHeading: 'Why HyperBFT skips fixed slot timers',
  whyBody:
    'Fixed-slot chains wait out a static timer even when validators finish voting early. HyperBFT implements optimistically responsive 2-chain HotStuff: as soon as > 2/3 of staked HYPE signs BlockVote to form a Qc, consensus advances immediately at actual network speed (~54ms avg round across 100,000-round ~90 min epochs), committing B(r) deterministically once consecutive ChildQcCommitProof (r+1) and GrandchildQcCommitProof (r+2) form with zero probabilistic reorgs.',
  clockItems: [
    {
      label: 'Q1 · BlockPropose & CLOB Match',
      timing: '0ms–14ms',
      detail:
        'A stake-weighted leader among the 27 active validators broadcasts BlockPropose, runs begin_block CLOB matching (up to ~200k orders/sec), and updates LtHash state.',
    },
    {
      label: 'Q2 · BlockVote & Heartbeat EMA',
      timing: '14ms–27ms',
      detail:
        'Peers verify the parent Qc, emit BlockVote + VoteAppHashAction, and exchange Heartbeat / HeartbeatAck probes tracked via validator_latency_ema.',
    },
    {
      label: 'Q3 · > 2/3 Qc or Tc / Jail Quorum',
      timing: '27ms–41ms',
      detail:
        'Strictly > 2/3 staked HYPE (67+ of 100) seals Qc immediately with no slot delay—or seals Tc and votes to jail an unresponsive peer (removed until self-unjail, no auto-slashing).',
    },
    {
      label: 'Q4 · 2-Chain Commit & Dual HyperEVM',
      timing: '41ms–54ms',
      detail:
        'Consecutive ChildQc + GrandchildQc locks CertifiedTwoChainCommit. Execution height increments ONLY when txCount > 0; crossing 1s or 60s l1_block_time boundaries triggers Small (3M) or Big (30M) HyperEVM blocks.',
    },
  ],
  castItems: [
    {
      name: 'PurrCore & 27 Active Validators',
      badge: '10K HYPE LOCK',
      detail:
        'Top 27 stake-weighted validators (10,000 HYPE self-delegation locked 1 year) propose blocks proportionally to stake and sign BlockVote + VoteAppHashAction.',
      tone: 'accent',
    },
    {
      name: 'HotStuff-2 Quorum Engine',
      badge: '2-CHAIN QC',
      detail:
        'CertifiedTwoChainCommit finalizes B(r) once ChildQcCommitProof(r+1) and GrandchildQcCommitProof(r+2) land consecutively—zero probabilistic reorgs.',
      tone: 'positive',
    },
    {
      name: 'Heartbeat & Jail Monitor',
      badge: 'NO AUTO-SLASH',
      detail:
        'Validators track Heartbeat / HeartbeatAck via validator_latency_ema. > 2/3 stake can jail a stalled validator out of the active 27 set until self-unjail.',
      tone: 'warning',
    },
    {
      name: 'HyperCore + HyperEVM (revm)',
      badge: '1s / 60s DUAL',
      detail:
        'Single unified consensus state runs on-chain CLOB matching plus 1s / 3M gas Small EVM blocks and 60s / 30M gas Big EVM blocks (usingBigBlocks: true).',
      tone: 'accent',
    },
  ],
  deepDiveHeading: 'Closed-Source Node Transparency & Round vs Height',
  deepDiveBody:
    'Transparency note: hl-node is distributed as signed closed-source binaries (hyperliquid-dex/node). Exact timeout millisecond constants shown here (such as the 350ms Tc ceiling and 18ms RTT model) are illustrative/inferred, whereas active validator count (27), 10,000 HYPE self-delegation, > 2/3 quorum, 100,000-round ~90m epochs (~54ms avg round), 0.2s median / 0.9s p99 latency, ~200k orders/sec, dual 1s/3M and 60s/30M HyperEVM blocks, and HotStuff-2 binary symbols (CertifiedTwoChainCommit, Qc, Tc, Heartbeat, validator_latency_ema) are verified from official Hyperliquid docs and hl-node binary build 5f658a69. Note also that consensus round increments every round, while execution height increments only when a committed round contains at least one transaction.',
  sourceLabel: `hyperliquid-dex/node (${HYPERLIQUID_NODE_BUILD.slice(0, 8)} binary) + official docs`,
  references: [
    HYPERLIQUID_REFS.twoChainCommit,
    HYPERLIQUID_REFS.quorumCert,
    HYPERLIQUID_REFS.heartbeat,
    HYPERLIQUID_REFS.hyperBftDocs,
    HYPERLIQUID_REFS.hyperEvmDualDocs,
  ],
};

export const HYPERLIQUID_SPEC: ProtocolSpecData = {
  chainName: 'Hyperliquid',
  forkName: HYPERLIQUID_FORK_NAME,
  tagline:
    'Optimistically responsive 2-chain HotStuff unifying on-chain CLOB and dual-block HyperEVM',
  clientRef: `${HYPERLIQUID_NODE_REPO} (signed binary ${HYPERLIQUID_NODE_BUILD.slice(0, 8)}) + hyperliquid-docs`,
  cadenceLabel: `~${AVG_ROUND_MS}ms avg round · ${MEDIAN_E2E_LATENCY_MS}ms median E2E · ${ACTIVE_VALIDATOR_SET_SIZE} validators`,
  features: [
    {
      code: 'OPT-RESP',
      name: 'Optimistic Responsiveness (~54ms Avg Round)',
      summary:
        'No fixed slot timer: rounds advance immediately once > 2/3 stake forms Qc. Mainnet 100,000-round epochs take ~90 min (~54ms/round), yielding 0.2s median / 0.9s p99 E2E latency and ~200,000 orders/sec.',
    },
    {
      code: '2-CHAIN',
      name: 'CertifiedTwoChainCommit (Zero Reorg)',
      summary:
        'Block B(r) commits deterministically once consecutive ChildQcCommitProof(r+1) and GrandchildQcCommitProof(r+2) certify it. Non-consecutive rounds pause finality until consecutive QCs resume.',
    },
    {
      code: 'R-VS-H',
      name: 'Consensus Round vs Execution Height',
      summary:
        'Consensus round increments on every round (including empty or Tc rounds). Execution height increments ONLY when a committed round contains at least one transaction (txCount > 0).',
    },
    {
      code: 'JAIL',
      name: 'Heartbeat EMA & > 2/3 Validator Jailing',
      summary:
        'Peers exchange Heartbeat / HeartbeatAck probes tracked in validator_latency_ema. > 2/3 staked HYPE votes to jail unresponsive validators out of the active 27 set until self-unjail (no automatic slashing).',
    },
    {
      code: 'DUAL-EVM',
      name: 'Unified HyperCore CLOB + Dual HyperEVM (revm)',
      summary:
        'Runs on-chain CLOB matching (begin_block -> CLOB -> LtHash VoteAppHashAction) alongside Small EVM blocks (1s, 3M gas) and Big EVM blocks (60s, 30M gas, opt-in usingBigBlocks: true) at l1_block_time % duration boundaries.',
    },
  ],
  notes: [
    {
      code: 'CLOSED',
      name: 'Closed-Source Binary Transparency',
      summary:
        'hl-node ships as signed closed-source binaries (build 5f658a69). Timeout ms constants (e.g. 350ms Tc ceiling, 18ms RTT multiplier) are illustrative/inferred; validator set, quorum, epochs, throughput, dual EVM blocks, and HotStuff-2 symbols are verified from official docs and binary symbols.',
    },
    {
      code: '> 2/3',
      name: 'Strict Supermajority Quorum',
      summary:
        'Quorum requires strictly > 2/3 of total staked HYPE (votedStake > floor(2 * totalStake / 3), e.g. 67 of 100 fails at 66) for Qc, Tc, and jail votes.',
    },
    {
      code: '27-VAL',
      name: 'Active Set & Stake Weighting',
      summary:
        '27 active validators, each requiring 10,000 HYPE self-delegation locked for 1 year, with stake-weighted block proposal rotation.',
    },
    {
      code: 'EPOCH',
      name: '100,000-Round Mainnet Epochs',
      summary:
        'Each epoch spans 100,000 consensus rounds (~90 minutes at ~54ms average round time) for validator set updates and reward accounting.',
    },
  ],
  references: [
    HYPERLIQUID_REFS.twoChainCommit,
    HYPERLIQUID_REFS.blockPropose,
    HYPERLIQUID_REFS.blockVote,
    HYPERLIQUID_REFS.quorumCert,
    HYPERLIQUID_REFS.childQcProof,
    HYPERLIQUID_REFS.grandchildQcProof,
    HYPERLIQUID_REFS.timeoutCert,
    HYPERLIQUID_REFS.heartbeat,
    HYPERLIQUID_REFS.latencyEma,
    HYPERLIQUID_REFS.appHashVote,
    HYPERLIQUID_REFS.hyperBftDocs,
    HYPERLIQUID_REFS.validatorsDocs,
    HYPERLIQUID_REFS.hyperEvmDualDocs,
  ],
};

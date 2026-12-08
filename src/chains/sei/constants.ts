import type {
  ChainAccent,
  ProducerColorKey,
  ProtocolGuideData,
  ProtocolSpecData,
} from '../../core/protocol.ts';
import type { ClientReference } from '../../core/types.ts';

export const SEI_REPO = 'sei-protocol/sei-chain';
export const SEI_BRANCH = 'main';
export const SEI_COMMIT = '99c7be78e6b6e1f240c93ee4dfdc5c6e611e08ae';

function createSeiRef(
  file: string,
  symbol: string,
  line?: number,
): ClientReference {
  const base: ClientReference = {
    repo: SEI_REPO,
    branch: SEI_BRANCH,
    commit: SEI_COMMIT,
    file,
    symbol,
  };
  return line === undefined ? base : { ...base, line };
}

export const SEI_CHAIN_ID = 'sei-giga' as const;
export const SEI_FORK_NAME = 'Sei Giga · Autobahn BFT' as const;

export const MAX_VALIDATORS = 100;
export const LANE_BLOCK_INTERVAL_MS = 150;
export const MIN_ROAD_BLOCK_INTERVAL_MS = 200;
export const TARGET_CUT_FINALITY_MS = 250;
export const TWO_PHASE_CUT_FINALITY_MS = 350;
export const CATCHUP_CUT_FINALITY_MS = 300;
export const VIEW_TIMEOUT_MS = 1_500;
export const PROPOSAL_TIMEOUT_MS = 1_500;
export const MAX_LANE_RANGE_IN_PROPOSAL = 10;
export const TARGET_GIGAGAS_PER_SEC = 5;

export const VISUAL_DURATION_MS = 8_000;
export const QUARTER_DURATION_MS = 2_000;

export const SEI_ACCENT: ChainAccent = {
  primaryLight: '#B33B54',
  primaryDark: '#F59BAA',
  softLight: '#FCE6EB',
  softDark: '#47212A',
};

export interface SeiLaneValidatorConfig {
  readonly id: string;
  readonly replicaIndex: number;
  readonly name: string;
  readonly shortName: string;
  readonly roleLabel: string;
  readonly stake: number;
  readonly colorKey: ProducerColorKey;
}

export const SEI_VALIDATORS: readonly SeiLaneValidatorConfig[] = [
  {
    id: 'seiyan-panda',
    replicaIndex: 0,
    name: 'SeiyanPanda',
    shortName: 'Seiyan',
    roleLabel: 'Lane 0 · 28% stake',
    stake: 28,
    colorKey: 'coral',
  },
  {
    id: 'giga-lane',
    replicaIndex: 1,
    name: 'GigaLane',
    shortName: 'GigaLn',
    roleLabel: 'Lane 1 · 26% stake',
    stake: 26,
    colorKey: 'amber',
  },
  {
    id: 'autobahn-red',
    replicaIndex: 2,
    name: 'AutobahnRed',
    shortName: 'Autobn',
    roleLabel: 'Lane 2 · 24% stake',
    stake: 24,
    colorKey: 'mint',
  },
  {
    id: 'turbo-cut',
    replicaIndex: 3,
    name: 'TurboCut',
    shortName: 'TurboC',
    roleLabel: 'Lane 3 · 22% stake',
    stake: 22,
    colorKey: 'slate',
  },
];

export const TOTAL_COMMITTEE_WEIGHT = SEI_VALIDATORS.reduce(
  (sum, validator) => sum + validator.stake,
  0,
);

export const SEI_REFS = {
  maxValidators: createSeiRef(
    'sei-tendermint/autobahn/types/committee.go',
    'MaxValidators',
    28,
  ),
  laneQuorum: createSeiRef(
    'sei-tendermint/autobahn/types/committee.go',
    'Committee.LaneQuorum',
    83,
  ),
  faultyWeight: createSeiRef(
    'sei-tendermint/autobahn/types/committee.go',
    'Committee.Faulty',
    88,
  ),
  prepareQuorum: createSeiRef(
    'sei-tendermint/autobahn/types/committee.go',
    'Committee.PrepareQuorum',
    95,
  ),
  commitQuorum: createSeiRef(
    'sei-tendermint/autobahn/types/committee.go',
    'Committee.CommitQuorum',
    102,
  ),
  appQuorum: createSeiRef(
    'sei-tendermint/autobahn/types/committee.go',
    'Committee.AppQuorum',
    109,
  ),
  autobahnParams: createSeiRef(
    'sei-tendermint/types/autobahn_params.go',
    'DefaultAutobahnParams',
    18,
  ),
  maxLaneRange: createSeiRef(
    'sei-tendermint/autobahn/types/road_block.go',
    'MaxLaneRangeInProposal',
    17,
  ),
  roadBlockHeader: createSeiRef(
    'sei-tendermint/autobahn/types/road_block.go',
    'RoadBlockHeader',
    42,
  ),
  laneQc: createSeiRef(
    'sei-tendermint/autobahn/types/lane_proposal.go',
    'LaneQC',
    31,
  ),
  fullTimeoutVote: createSeiRef(
    'sei-tendermint/autobahn/types/timeout.go',
    'FullTimeoutVote',
    24,
  ),
  appQc: createSeiRef(
    'sei-tendermint/autobahn/types/app.go',
    'AppQC',
    19,
  ),
} as const;

export const SEI_GUIDE: ProtocolGuideData = {
  title: 'Sei Giga Autobahn BFT in ~250ms Cuts',
  subtitle: 'Parallel f+1 data lanes decoupled from 2f+1 consensus cuts and async EVM execution',
  mascotNote:
    'SeiyanPanda ties on the speed headband and runs parallel 150ms data lanes in 8-second slow motion so you can watch f+1 PoA certificates, RoadBlock cuts, non-blocking timeouts, and tip-priority merges.',
  whyHeading: 'Why Autobahn eliminates post-timeout throughput hangovers',
  whyBody:
    'In classic leader-bound BFT, a stalled proposer halts transaction dissemination until view change completes. Sei Giga separates data dissemination into independent per-validator lanes certified by f+1 Proof-of-Availability (LaneQC) every 150ms. Even when a Cut Leader stalls for 1500ms, lanes keep streaming blocks so the next cut commits the accumulated LaneRange [first, next) in one shot.',
  clockItems: [
    {
      label: 'Q1 · Parallel Data Lanes',
      timing: 'Every 150ms',
      detail:
        'Every validator independently proposes lane batches every 150ms in parallel rather than waiting on a single consensus proposer.',
    },
    {
      label: 'Q2 · f+1 LaneQC PoA',
      timing: '34 / 100 stake',
      detail:
        'Each lane batch needs only f+1 (> 1/3) votes for a LaneQC Proof of Availability, guaranteeing at least one honest replica stores the batch and its prefix.',
    },
    {
      label: 'Q3 · 2f+1 RoadBlock Cut',
      timing: '>= 200ms (~250ms)',
      detail:
        'The Cut Leader packs certified lane tips into a compact RoadBlockHeader. sei-chain runs 2-phase PrepareQC -> CommitQC (>= 2f+1); SOSP Autobahn also defines a 1-round 3f+1 (100%) FastCommit.',
    },
    {
      label: 'Q4 · Tip Merge & AppQC',
      timing: 'Async 5 Gigagas',
      detail:
        'Executors fetch any missing lane payloads off-path, sort committed lanes by descending max tx tip (tie-break replica index), drop duplicate hashes, execute parallel EVM, and seal AppQC (>= 2f+1).',
    },
  ],
  castItems: [
    {
      name: 'SeiyanPanda & Lane Proposers',
      badge: '150ms LANES',
      detail:
        'Up to 100 validators run asynchronous parallel data lanes. Each LaneQC chains its own prefix without global BFT coordination.',
      tone: 'accent',
    },
    {
      name: 'LaneQC Proof-of-Availability',
      badge: 'f+1 (34/100)',
      detail:
        'Committee.LaneQuorum() = faulty + 1. Lowering PoA to f+1 avoids waiting for 2f+1 during data dissemination while preserving guaranteed honest retrieval.',
      tone: 'positive',
    },
    {
      name: 'RoadBlockHeader Cut & TimeoutQC',
      badge: '2f+1 (67/100)',
      detail:
        'PrepareQC, CommitQC, and FullTimeoutVote -> TimeoutQC (1500ms) all require total - faulty (>= 2f+1). Each cut commits up to 10 blocks per lane.',
      tone: 'warning',
    },
    {
      name: 'Async Block-STM & AppQC',
      badge: 'TIP MERGE',
      detail:
        'Deterministic tip-priority lane ordering with cross-lane duplicate tx pruning feeds parallel EVM execution targeting 5 gigagas/sec before 2f+1 AppQC.',
      tone: 'positive',
    },
  ],
  deepDiveHeading: 'Deterministic Tip-Priority Merge & Async AppQC (arXiv:2505.14914 §4.1)',
  deepDiveBody:
    'After CommitQC fixes global cut order, execution runs completely off the consensus critical path. Replicas pull any missing lane bodies referenced by LaneQC pointers, sort newly committed lanes by highest transaction tip descending (breaking ties by ascending replica index), preserve intra-lane ordering, skip duplicate transaction hashes already executed in higher-priority lanes, execute in parallel, and certify the state root via >= 2f+1 AppQC.',
  sourceLabel: `${SEI_REPO} @ ${SEI_COMMIT.slice(0, 8)}`,
  references: [
    SEI_REFS.laneQuorum,
    SEI_REFS.commitQuorum,
    SEI_REFS.autobahnParams,
    SEI_REFS.maxLaneRange,
    SEI_REFS.fullTimeoutVote,
    SEI_REFS.appQc,
  ],
};

export const SEI_SPEC: ProtocolSpecData = {
  chainName: 'Sei',
  forkName: SEI_FORK_NAME,
  tagline: 'Autobahn BFT parallel f+1 data lanes, 2f+1 RoadBlock cuts, and async 5-gigagas EVM',
  clientRef: `${SEI_REPO} (${SEI_BRANCH} @ ${SEI_COMMIT.slice(0, 8)})`,
  cadenceLabel: `${LANE_BLOCK_INTERVAL_MS}ms lanes · >=${MIN_ROAD_BLOCK_INTERVAL_MS}ms cuts · ${VIEW_TIMEOUT_MS}ms timeout`,
  features: [
    {
      code: 'LANE-POA',
      name: 'f+1 LaneQC Proof of Availability',
      summary:
        'Committee.LaneQuorum() = faulty + 1 (34 of 100 stake). Parallel lanes emit every 150ms and certify availability once at least one honest validator holds the batch and prefix.',
    },
    {
      code: 'CUT-BFT',
      name: '2f+1 PrepareQC -> CommitQC (+ Paper 3f+1 FastCommit)',
      summary:
        'sei-chain runs 2-phase PrepareQC -> CommitQC at total - faulty (67 of 100) every >= 200ms (~250-400ms finality). SOSP Autobahn (arXiv:2401.10369) additionally specifies a 1-round unanimous 3f+1 (100%) FastCommit.',
    },
    {
      code: 'NO-STALL',
      name: 'Non-Blocking Lanes Through 1500ms ViewTimeout',
      summary:
        'ViewTimeout = ProposalTimeout = 1500ms. FullTimeoutVote -> TimeoutQC rotates the cut leader while parallel data lanes continue certifying LaneQCs uninterrupted.',
    },
    {
      code: 'RANGE-10',
      name: 'MaxLaneRangeInProposal = 10 Cap',
      summary:
        'Each RoadBlockHeader commits LaneRange [first, next) capped at 10 blocks per lane per cut, absorbing post-timeout backlogs smoothly without unbounded headers.',
    },
    {
      code: 'TIP-EVM',
      name: 'Deterministic Tip-Priority Merge & 2f+1 AppQC',
      summary:
        'arXiv:2505.14914 §4.1 sorts committed lanes by descending max tx tip (tie-break ascending replica index), preserves intra-lane order, deduplicates cross-lane tx hashes, executes async parallel EVM (5 gigagas target), and seals AppQC (>= 2f+1).',
    },
  ],
  notes: [
    {
      code: 'f+1',
      name: 'Faulty Bound & Lane PoA Math',
      summary:
        'Faulty(n) = floor((n - 1) / 3). For n = 100, f = 33 so LaneQuorum = 34 (> 1/3) and Prepare/Commit/Timeout/AppQuorum = 67 (>= 2f+1).',
    },
    {
      code: '3f+1',
      name: 'Paper FastCommit vs sei-chain Go',
      summary:
        'Autobahn SOSP 2024 defines unanimous 100% (3f+1) 1-round FastCommit. sei-chain@99c7be78 implements the 2-phase >= 2f+1 PrepareQC -> CommitQC path in production.',
    },
    {
      code: 'VAL-100',
      name: 'Committee Cap',
      summary:
        'MaxValidators = 100 in sei-tendermint/autobahn/types/committee.go:28.',
    },
    {
      code: 'OFF-PATH',
      name: 'Off-Path Payload Sync',
      summary:
        'RoadBlockHeader carries compact LaneQC tips rather than raw transaction bodies; executors fetch missing lane batches asynchronously after CommitQC.',
    },
  ],
  references: [
    SEI_REFS.maxValidators,
    SEI_REFS.laneQuorum,
    SEI_REFS.faultyWeight,
    SEI_REFS.prepareQuorum,
    SEI_REFS.commitQuorum,
    SEI_REFS.appQuorum,
    SEI_REFS.autobahnParams,
    SEI_REFS.maxLaneRange,
    SEI_REFS.roadBlockHeader,
    SEI_REFS.laneQc,
    SEI_REFS.fullTimeoutVote,
    SEI_REFS.appQc,
  ],
};

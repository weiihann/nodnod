import type { ProtocolScenario } from '../../core/protocol.ts';
import {
  CATCHUP_CUT_FINALITY_MS,
  LANE_BLOCK_INTERVAL_MS,
  MAX_LANE_RANGE_IN_PROPOSAL,
  TARGET_CUT_FINALITY_MS,
  TARGET_GIGAGAS_PER_SEC,
  TWO_PHASE_CUT_FINALITY_MS,
  VIEW_TIMEOUT_MS,
} from './constants.ts';

export type SeiScenarioId =
  | 'live-loop'
  | 'happy-lanes-cut'
  | 'two-phase-appqc'
  | 'stalled-cut-lanes-live'
  | 'straggler-no-poa'
  | 'backlog-tip-merge';

export type SeiRoundMode =
  | 'happy-lanes-cut'
  | 'two-phase-appqc'
  | 'stalled-cut-lanes-live'
  | 'straggler-no-poa'
  | 'backlog-tip-merge';

export interface SeiModeProfile {
  readonly mode: SeiRoundMode;
  readonly realDurationMs: number;
  readonly cadenceTag: string;
  readonly cutLeaderStalled: boolean;
  readonly stragglerReplicaIndex: number | null;
  readonly paperFastCommitEligible: boolean;
  readonly lanePoaWeights: readonly [number, number, number, number];
  readonly laneNewBlocks: readonly [number, number, number, number];
  readonly initialBacklogPerLane: readonly [number, number, number, number];
  readonly targetCutVoteWeight: number;
  readonly targetAppQcWeight: number;
  readonly gigagasRate: number;
  readonly note: string;
  readonly keeperCallout: string;
}

export const SEI_SCENARIOS: readonly ProtocolScenario[] = [
  {
    id: 'live-loop',
    shortLabel: 'Live Loop',
    name: 'Live Sei Giga Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Continuous parallel-lane cycle in slow motion: 150ms data lanes, > 1/3 data availability receipts, 2/3+ global ordering checkpoints, non-blocking 1,500ms timeouts, straggler isolation, and 10-block backlog merges.',
    watchFor:
      'Watch all 4 parallel lanes keep streaming every 150ms even during a 1,500ms leader timeout, then drain up to 10 blocks per lane in one checkpoint.',
  },
  {
    id: 'happy-lanes-cut',
    shortLabel: 'Happy Lanes',
    name: 'Parallel Lanes & Fast Checkpoint',
    badge: '~250ms CUT',
    badgeTone: 'positive',
    summary: `All 4 lanes stream batches every ${LANE_BLOCK_INTERVAL_MS}ms and earn a > 1/3 (34/100) data availability receipt. A global checkpoint orders all 4 parallel lanes with 2/3+ votes (67/100) and hits 100% unanimous fast-track agreement.`,
    watchFor:
      'Compare the lighter > 1/3 (34%) availability threshold against the 2/3+ (67%) global ordering vote and the 100% unanimous fast-track option.',
  },
  {
    id: 'two-phase-appqc',
    shortLabel: '2-Step Exec',
    name: '2-Phase Ordering & Async Execution Proof',
    badge: '2/3+ EXEC',
    badgeTone: 'accent',
    summary: `With 82 of 100 stake online (below 100% unanimous), the chain runs two-phase 2/3+ ordering in ~${TWO_PHASE_CUT_FINALITY_MS}ms, fetches lane data off-path, executes at ~${TARGET_GIGAGAS_PER_SEC} gigagas/sec, and seals the 2/3+ execution proof.`,
    watchFor:
      'Notice global ordering finishing first before executors asynchronously merge transactions by tip and confirm the final state with 2/3+ votes.',
  },
  {
    id: 'stalled-cut-lanes-live',
    shortLabel: 'Timeout Live',
    name: 'Stalled Leader, Non-Blocking Lanes',
    badge: '1500ms TMO',
    badgeTone: 'warning',
    summary: `The checkpoint leader stalls until a ${VIEW_TIMEOUT_MS}ms 2/3+ timeout rotates it out, yet all 4 parallel lanes keep streaming every ${LANE_BLOCK_INTERVAL_MS}ms and gathering > 1/3 availability receipts with zero throughput drop.`,
    watchFor:
      'Watch Step 1 lane bars keep climbing to +9/+10 blocks while Step 2 handles the timeout — data sharing never freezes on a stalled leader.',
  },
  {
    id: 'straggler-no-poa',
    shortLabel: 'Slow Lane',
    name: 'Slow Lane Excluded (< 1/3 Availability)',
    badge: '3/4 LANES',
    badgeTone: 'danger',
    summary:
      'TurboCut gathers only 28 of 100 availability votes (below the 34 needed for > 1/3). The global checkpoint skips that unconfirmed lane so the other 3 lanes finalize on schedule.',
    watchFor:
      'See TurboCut fall short of the 34% availability line and get left out of the graph while SeiyanPanda, GigaLane, and AutobahnRed commit cleanly.',
  },
  {
    id: 'backlog-tip-merge',
    shortLabel: 'Tip Merge Cap',
    name: 'Backlog Cap (10/Lane) & Tip Merge',
    badge: '10/LANE CAP',
    badgeTone: 'positive',
    summary: `After a leader timeout, parallel lanes hold 12–14 confirmed blocks each. The next checkpoint caps each lane at ${MAX_LANE_RANGE_IN_PROPOSAL} blocks (40 blocks total), merges lanes by highest transaction tip, and drops duplicate transactions.`,
    watchFor:
      'Inspect the bottom tiles to see lanes sorted by highest transaction tip (ties broken by lane index) with duplicate transactions pruned before execution.',
  },
];

export const SEI_MODE_PROFILES: Readonly<Record<SeiRoundMode, SeiModeProfile>> = {
  'happy-lanes-cut': {
    mode: 'happy-lanes-cut',
    realDurationMs: TARGET_CUT_FINALITY_MS,
    cadenceTag: `~${TARGET_CUT_FINALITY_MS}ms cut · slow-mo`,
    cutLeaderStalled: false,
    stragglerReplicaIndex: null,
    paperFastCommitEligible: true,
    lanePoaWeights: [54, 52, 48, 46],
    laneNewBlocks: [2, 2, 2, 2],
    initialBacklogPerLane: [0, 0, 0, 0],
    targetCutVoteWeight: 100,
    targetAppQcWeight: 92,
    gigagasRate: 4.8,
    note: 'All 4 lanes earned > 1/3 data availability receipts; global checkpoint cleared 2/3+ ordering and hit the 100% unanimous fast-track option.',
    keeperCallout: 'All 4 lanes confirmed available (> 1/3)! Global checkpoint ordered them in ~250ms.',
  },
  'two-phase-appqc': {
    mode: 'two-phase-appqc',
    realDurationMs: TWO_PHASE_CUT_FINALITY_MS,
    cadenceTag: `~${TWO_PHASE_CUT_FINALITY_MS}ms 2-phase · slow-mo`,
    cutLeaderStalled: false,
    stragglerReplicaIndex: null,
    paperFastCommitEligible: false,
    lanePoaWeights: [48, 46, 44, 42],
    laneNewBlocks: [2, 3, 2, 2],
    initialBacklogPerLane: [0, 0, 0, 0],
    targetCutVoteWeight: 82,
    targetAppQcWeight: 80,
    gigagasRate: 5.0,
    note: '82% stake online (below 100% unanimous) runs two-phase 2/3+ global ordering, followed by async parallel EVM and a 2/3+ execution proof.',
    keeperCallout: 'Two-phase 2/3+ checkpoint ordered all lanes; async 5-gigagas EVM sealed the execution proof!',
  },
  'stalled-cut-lanes-live': {
    mode: 'stalled-cut-lanes-live',
    realDurationMs: VIEW_TIMEOUT_MS,
    cadenceTag: `${VIEW_TIMEOUT_MS}ms timeout · slow-mo`,
    cutLeaderStalled: true,
    stragglerReplicaIndex: null,
    paperFastCommitEligible: false,
    lanePoaWeights: [50, 48, 46, 44],
    laneNewBlocks: [9, 10, 9, 8],
    initialBacklogPerLane: [0, 0, 0, 0],
    targetCutVoteWeight: 76,
    targetAppQcWeight: 0,
    gigagasRate: 0,
    note: `Checkpoint leader stalled toward the ${VIEW_TIMEOUT_MS}ms 2/3+ timeout, while all 4 parallel lanes kept earning > 1/3 availability receipts every ${LANE_BLOCK_INTERVAL_MS}ms.`,
    keeperCallout: 'Checkpoint leader stalled for 1,500ms, yet all 4 parallel lanes kept streaming every 150ms!',
  },
  'straggler-no-poa': {
    mode: 'straggler-no-poa',
    realDurationMs: TARGET_CUT_FINALITY_MS,
    cadenceTag: `~${TARGET_CUT_FINALITY_MS}ms cut · slow-mo`,
    cutLeaderStalled: false,
    stragglerReplicaIndex: 3,
    paperFastCommitEligible: false,
    lanePoaWeights: [52, 48, 46, 28],
    laneNewBlocks: [2, 2, 2, 1],
    initialBacklogPerLane: [0, 0, 0, 0],
    targetCutVoteWeight: 78,
    targetAppQcWeight: 78,
    gigagasRate: 3.7,
    note: 'TurboCut reached only 28% availability (below the 34% > 1/3 threshold) and was skipped; the 3 confirmed lanes finalized on time.',
    keeperCallout: 'TurboCut missed > 1/3 availability (28 < 34)! The checkpoint finalized the 3 ready lanes cleanly.',
  },
  'backlog-tip-merge': {
    mode: 'backlog-tip-merge',
    realDurationMs: CATCHUP_CUT_FINALITY_MS,
    cadenceTag: `~${CATCHUP_CUT_FINALITY_MS}ms catch-up · slow-mo`,
    cutLeaderStalled: false,
    stragglerReplicaIndex: null,
    paperFastCommitEligible: false,
    lanePoaWeights: [56, 54, 50, 48],
    laneNewBlocks: [2, 2, 2, 2],
    initialBacklogPerLane: [11, 10, 12, 9],
    targetCutVoteWeight: 86,
    targetAppQcWeight: 84,
    gigagasRate: 5.0,
    note: `Next checkpoint leader capped each lane at ${MAX_LANE_RANGE_IN_PROPOSAL} blocks (40 blocks in 1 cut), merged lanes by highest tip, and dropped duplicate transactions.`,
    keeperCallout: 'Zero throughput hangover! 40 queued lane blocks merged by highest tip in one checkpoint.',
  },
};

const LIVE_LOOP_CYCLE: readonly SeiRoundMode[] = [
  'happy-lanes-cut',
  'two-phase-appqc',
  'stalled-cut-lanes-live',
  'backlog-tip-merge',
  'straggler-no-poa',
  'happy-lanes-cut',
];

export function isSeiScenarioId(value: string): value is SeiScenarioId {
  return SEI_SCENARIOS.some((scenario) => scenario.id === value);
}

export function resolveSeiModeForCycle(
  scenarioId: SeiScenarioId,
  cycleIndex: number,
): SeiRoundMode {
  if (scenarioId !== 'live-loop') {
    return scenarioId;
  }
  const normalized =
    ((cycleIndex % LIVE_LOOP_CYCLE.length) + LIVE_LOOP_CYCLE.length) %
    LIVE_LOOP_CYCLE.length;
  return LIVE_LOOP_CYCLE[normalized] ?? 'happy-lanes-cut';
}

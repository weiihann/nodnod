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
      'Continuous Autobahn BFT cycle in slow motion: parallel 150ms data lanes, f+1 LaneQC PoA, 2f+1 RoadBlock cuts, non-blocking 1500ms cut timeouts, straggler isolation, and 10-block backlog tip-merges.',
    watchFor:
      'Watch parallel lanes keep advancing every 150ms even during a 1500ms Cut Leader timeout, then drain up to 10 blocks per lane in one cut.',
  },
  {
    id: 'happy-lanes-cut',
    shortLabel: 'Happy Lanes',
    name: 'Parallel Lanes & Fast Cut',
    badge: '~250ms CUT',
    badgeTone: 'positive',
    summary: `All 4 lanes stream batches every ${LANE_BLOCK_INTERVAL_MS}ms and certify f+1 (34/100) LaneQC PoA. The Cut Leader commits all 4 tips in one RoadBlockHeader at >= 2f+1 (67/100) and hits 100/100 (SOSP Autobahn 3f+1 FastCommit).`,
    watchFor:
      'Compare the f+1 (34) LaneQC PoA threshold against the 2f+1 (67) sei-chain cut quorum and the 3f+1 (100) paper FastCommit shortcut.',
  },
  {
    id: 'two-phase-appqc',
    shortLabel: '2-Phase AppQC',
    name: '2-Phase Cut & Async AppQC',
    badge: '2f+1 APPQC',
    badgeTone: 'accent',
    summary: `With 82/100 committee online (< 3f+1 paper FastCommit), sei-chain executes 2-phase PrepareQC -> CommitQC (>= 2f+1) in ~${TWO_PHASE_CUT_FINALITY_MS}ms, fetches lane payloads off-path, runs Block-STM (~${TARGET_GIGAGAS_PER_SEC} gigagas), and seals AppQC.`,
    watchFor:
      'Notice consensus finalizing order via CommitQC before executors asynchronously merge tips and certify state via >= 2f+1 AppQC.',
  },
  {
    id: 'stalled-cut-lanes-live',
    shortLabel: 'Timeout Live',
    name: 'Stalled Cut, Non-Blocking Lanes',
    badge: '1500ms TMO',
    badgeTone: 'warning',
    summary: `The Cut Leader stalls until FullTimeoutVote -> TimeoutQC (${VIEW_TIMEOUT_MS}ms, >= 2f+1), yet all 4 parallel data lanes keep proposing every ${LANE_BLOCK_INTERVAL_MS}ms and certifying f+1 LaneQCs with zero throughput hangover.`,
    watchFor:
      'Watch Tier 1 lane bars keep climbing to +9/+10 blocks while Tier 2 switches to TimeoutQC — data dissemination never stalls on a faulty Cut Leader.',
  },
  {
    id: 'straggler-no-poa',
    shortLabel: 'No PoA Lane',
    name: 'Straggler Lane Excluded (< f+1)',
    badge: '3/4 LANES',
    badgeTone: 'danger',
    summary:
      'TurboCut lane gathers only 28/100 PoA signatures (below f+1 = 34). Autobahn excludes the uncertified lane tip from the RoadBlockHeader cut so the other 3 lanes finalize on schedule.',
    watchFor:
      'See TurboCut fall below the 34/100 f+1 PoA line and become isolated in the DAG while SeiyanPanda, GigaLane, and AutobahnRed commit cleanly.',
  },
  {
    id: 'backlog-tip-merge',
    shortLabel: 'Tip Merge Cap',
    name: 'Backlog Cap (10) & Tip Merge',
    badge: '10/LANE CAP',
    badgeTone: 'positive',
    summary: `After a cut timeout, parallel lanes hold 12–14 certified blocks each. The next Cut Leader enforces MaxLaneRangeInProposal = ${MAX_LANE_RANGE_IN_PROPOSAL}, commits 40 blocks in one cut, merges by descending max tip, and drops duplicate tx hashes.`,
    watchFor:
      'Inspect Tier 4 footer cells to see lanes re-ordered by max tip (tie-broken by replica index) with cross-lane duplicate tx hashes pruned before AppQC.',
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
    note: 'All 4 lanes cleared f+1 (34) LaneQC PoA; RoadBlock cut passed 2f+1 (67) and hit unanimous 3f+1 (100) paper FastCommit.',
    keeperCallout: '4/4 LaneQCs certified at f+1! RoadBlock cut finalized at ~250ms.',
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
    note: '82/100 stake (< 3f+1) runs sei-chain 2-phase PrepareQC -> CommitQC (>= 2f+1), followed by async Block-STM and AppQC.',
    keeperCallout: 'PrepareQC -> CommitQC finalized cut; async 5 gigagas EVM sealed AppQC!',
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
    note: `Cut Leader stalled toward ${VIEW_TIMEOUT_MS}ms TimeoutQC (>= 2f+1), while all 4 parallel lanes kept certifying f+1 LaneQCs every ${LANE_BLOCK_INTERVAL_MS}ms.`,
    keeperCallout: 'Cut Leader stalled for 1500ms, yet all 4 data lanes kept flying at 150ms!',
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
    note: 'TurboCut reached only 28/100 (< 34 f+1 LaneQC PoA) and was excluded from the cut; 3 certified lanes finalized without delay.',
    keeperCallout: 'TurboCut missed f+1 PoA (28 < 34)! Cut committed the 3 certified lanes cleanly.',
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
    note: `Next Cut Leader clamped accumulated lanes at MaxLaneRangeInProposal=${MAX_LANE_RANGE_IN_PROPOSAL} (40 blocks in 1 cut), sorted by max tip, and pruned duplicate tx hashes.`,
    keeperCallout: 'Zero throughput hangover! 40 backlog lane blocks merged by tip priority in 1 cut.',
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

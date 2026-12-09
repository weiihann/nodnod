import type { ProtocolScenario } from '../../core/protocol.ts';
import {
  EXECUTION_DELAY,
  ROUND_TIMEOUT_MS,
  VOTE_PACE_MS,
} from './constants.ts';
import type { HighExtendKind } from './rules.ts';

export type MonadScenarioId =
  | 'live-loop'
  | 'happy-2chain'
  | 'timeout-tc'
  | 'tail-fork-repropose'
  | 'nec-recovery'
  | 'non-consecutive-pause';

export type MonadRoundMode =
  | 'happy-2chain'
  | 'timeout-tc'
  | 'tail-fork-repropose'
  | 'nec-recovery'
  | 'non-consecutive-pause';

export interface MonadModeProfile {
  readonly mode: MonadRoundMode;
  readonly realDurationMs: number;
  readonly cadenceTag: string;
  readonly isTimeoutRound: boolean;
  readonly leaderFaulty: boolean;
  readonly parentQcGap: number;
  readonly tcHighExtendKind: HighExtendKind | null;
  readonly leaderHasCoherentTip: boolean;
  readonly necRequired: boolean;
  readonly targetHonestStake: number;
  readonly targetQuorumStake: number;
  readonly txCount: number;
  readonly gasMillions: number;
  readonly payloadMb: number;
  readonly note: string;
  readonly keeperCallout: string;
}

export const MONAD_SCENARIOS: readonly ProtocolScenario[] = [
  {
    id: 'live-loop',
    shortLabel: 'Live Loop',
    name: 'Live MonadBFT Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Steady 300ms rounds played in slow motion, mixing smooth 2-round commits with occasional 700ms timeouts, tip re-proposals, missing-tip recovery, and commit pauses.',
    watchFor:
      'Watch 2-hop chunks fan out, > 1/3 and > 2/3 stake meters cross their lines, and transaction execution trail consensus by 3 blocks.',
  },
  {
    id: 'happy-2chain',
    shortLabel: '2-Chain Happy',
    name: 'Happy 2-Round Finality',
    badge: '600ms FINAL',
    badgeTone: 'positive',
    summary: `The leader broadcasts chunks in a ${VOTE_PACE_MS}ms round. Two consecutive approvals finalize the previous block in ~600ms while transactions finish executing ${EXECUTION_DELAY} blocks behind consensus.`,
    watchFor:
      'Watch the consecutive-round check turn green as stake crosses > 1/3 and > 2/3 and the previous block locks in as Finalized.',
  },
  {
    id: 'timeout-tc',
    shortLabel: 'Timeout TC',
    name: 'Leader Stall & Timeout Proof',
    badge: '700ms TC',
    badgeTone: 'warning',
    summary: `When a leader goes silent, over 1/3 timeouts speed up recovery until over 2/3 stake signs a Timeout proof at ${ROUND_TIMEOUT_MS}ms and advances to the next round.`,
    watchFor:
      'Watch the > 1/3 trigger fire first, then the > 2/3 timeout proof lock in the highest seen block across validators.',
  },
  {
    id: 'tail-fork-repropose',
    shortLabel: 'Tail-Fork Guard',
    name: 'Surviving Tip Re-Proposal',
    badge: 'RE-PROPOSE',
    badgeTone: 'accent',
    summary:
      'A timeout proof points to an unconfirmed block tip from the previous round. Because the next leader has that block, it must re-propose it right away and validators skip the 300ms pacing wait.',
    watchFor:
      'See the surviving tip carried forward instead of dropped, protecting user transactions from being orphaned.',
  },
  {
    id: 'nec-recovery',
    shortLabel: 'NEC Recovery',
    name: 'Missing Tip & No-Endorsement Proof',
    badge: 'NEC > 2/3',
    badgeTone: 'danger',
    summary:
      'A timeout points to a block tip nobody received. The leader asks validators to confirm the tip is missing, and once over 2/3 stake signs a No-Endorsement proof, a fresh block is cleared.',
    watchFor:
      'Watch over 2/3 stake agree the missing tip cannot be certified before the leader builds a clean fresh block.',
  },
  {
    id: 'non-consecutive-pause',
    shortLabel: '2-Chain Pause',
    name: 'Skipped-Round Finality Pause',
    badge: 'PAUSED',
    badgeTone: 'warning',
    summary:
      'Over 2/3 stake approves a block right after a skipped round. Block production continues, but finality pauses until two consecutive rounds both earn approvals.',
    watchFor:
      'Watch the > 2/3 approval succeed while 2-round finality waits for the next consecutive round.',
  },
];

export const MONAD_MODE_PROFILES: Readonly<Record<MonadRoundMode, MonadModeProfile>> = {
  'happy-2chain': {
    mode: 'happy-2chain',
    realDurationMs: VOTE_PACE_MS,
    cadenceTag: `${VOTE_PACE_MS}ms round · slow-mo`,
    isTimeoutRound: false,
    leaderFaulty: false,
    parentQcGap: 1,
    tcHighExtendKind: null,
    leaderHasCoherentTip: false,
    necRequired: false,
    targetHonestStake: 56,
    targetQuorumStake: 80,
    txCount: 3_420,
    gasMillions: 138,
    payloadMb: 1.36,
    note: 'Two consecutive majority approvals finalize the previous block in ~600ms while execution settles 3 blocks behind.',
    keeperCallout: 'Two approvals in a row! Previous block finalized and execution caught up 3 blocks behind.',
  },
  'timeout-tc': {
    mode: 'timeout-tc',
    realDurationMs: ROUND_TIMEOUT_MS,
    cadenceTag: `${ROUND_TIMEOUT_MS}ms timeout · slow-mo`,
    isTimeoutRound: true,
    leaderFaulty: true,
    parentQcGap: 1,
    tcHighExtendKind: 'TIP',
    leaderHasCoherentTip: false,
    necRequired: false,
    targetHonestStake: 46,
    targetQuorumStake: 74,
    txCount: 0,
    gasMillions: 0,
    payloadMb: 0,
    note: `Leader stalled. Over 1/3 timeouts sped up recovery and over 2/3 stake sealed a Timeout proof at ${ROUND_TIMEOUT_MS}ms.`,
    keeperCallout: '700ms timeout hit! Over 2/3 stake signed a timeout proof to move on.',
  },
  'tail-fork-repropose': {
    mode: 'tail-fork-repropose',
    realDurationMs: VOTE_PACE_MS,
    cadenceTag: `${VOTE_PACE_MS}ms fast-vote · slow-mo`,
    isTimeoutRound: false,
    leaderFaulty: false,
    parentQcGap: 2,
    tcHighExtendKind: 'TIP',
    leaderHasCoherentTip: true,
    necRequired: false,
    targetHonestStake: 54,
    targetQuorumStake: 80,
    txCount: 3_180,
    gasMillions: 124,
    payloadMb: 1.22,
    note: 'The leader holds the surviving tip from the timeout proof, re-proposes it immediately, and validators skip the 300ms wait.',
    keeperCallout: 'Tail-fork blocked! The surviving tip was re-proposed instead of dropped.',
  },
  'nec-recovery': {
    mode: 'nec-recovery',
    realDurationMs: ROUND_TIMEOUT_MS,
    cadenceTag: `${ROUND_TIMEOUT_MS}ms recovery · slow-mo`,
    isTimeoutRound: false,
    leaderFaulty: false,
    parentQcGap: 2,
    tcHighExtendKind: 'TIP',
    leaderHasCoherentTip: false,
    necRequired: true,
    targetHonestStake: 44,
    targetQuorumStake: 76,
    txCount: 2_890,
    gasMillions: 112,
    payloadMb: 1.08,
    note: 'The previous tip is missing. Over 2/3 stake signed a No-Endorsement proof, clearing a fresh block on the last confirmed block.',
    keeperCallout: 'Over 2/3 agreed the missing tip is gone and cleared a fresh block!',
  },
  'non-consecutive-pause': {
    mode: 'non-consecutive-pause',
    realDurationMs: VOTE_PACE_MS,
    cadenceTag: `${VOTE_PACE_MS}ms round · slow-mo`,
    isTimeoutRound: false,
    leaderFaulty: false,
    parentQcGap: 2,
    tcHighExtendKind: 'QC',
    leaderHasCoherentTip: false,
    necRequired: false,
    targetHonestStake: 56,
    targetQuorumStake: 80,
    txCount: 3_510,
    gasMillions: 141,
    payloadMb: 1.4,
    note: 'Approval landed after a skipped round. Block production continues, while 2-round finality waits for the next consecutive round.',
    keeperCallout: 'Block approved after a gap! Finality pauses for one more consecutive round.',
  },
};

const LIVE_LOOP_CYCLE: readonly MonadRoundMode[] = [
  'happy-2chain',
  'happy-2chain',
  'timeout-tc',
  'tail-fork-repropose',
  'non-consecutive-pause',
  'happy-2chain',
  'timeout-tc',
  'nec-recovery',
];

export function isMonadScenarioId(value: string): value is MonadScenarioId {
  return MONAD_SCENARIOS.some((scenario) => scenario.id === value);
}

export function resolveModeForRound(
  scenarioId: MonadScenarioId,
  cycleIndex: number,
): MonadRoundMode {
  if (scenarioId !== 'live-loop') {
    return scenarioId;
  }
  const normalized = ((cycleIndex % LIVE_LOOP_CYCLE.length) + LIVE_LOOP_CYCLE.length) % LIVE_LOOP_CYCLE.length;
  return LIVE_LOOP_CYCLE[normalized] ?? 'happy-2chain';
}

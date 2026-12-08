import type { ProtocolScenario } from '../../core/protocol.ts';
import {
  DELTA_MS,
  EXECUTION_DELAY,
  LOCAL_PROCESSING_MS,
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
      'Continuous 300ms MonadBFT rounds in slow motion, weaving happy 2-chain commits with occasional Pacemaker timeouts, Tip re-proposals, NEC recovery, and commit pauses.',
    watchFor:
      'Watch RaptorCast chunks fan out, > 1/3 and > 2/3 stake meters cross thresholds, and execution trail consensus by 3 blocks.',
  },
  {
    id: 'happy-2chain',
    shortLabel: '2-Chain Happy',
    name: 'Happy 2-Chain Finality',
    badge: '600ms FINAL',
    badgeTone: 'positive',
    summary: `Leader broadcasts via 2.5x RaptorCast in ${VOTE_PACE_MS}ms. Consecutive QCs (qc.round == parent_qc.round + 1) finalize B(r-1) in ~600ms while execution settles seq_num - ${EXECUTION_DELAY}.`,
    watchFor:
      'Notice the consecutive QC check turning green as both > 1/3 and > 2/3 stake lock in and B(r-1) moves from Voted to Finalized.',
  },
  {
    id: 'timeout-tc',
    shortLabel: 'Timeout TC',
    name: 'Pacemaker Timeout & TC',
    badge: '700ms TC',
    badgeTone: 'warning',
    summary: `When a leader stalls, remote timeouts crossing > 1/3 trigger Pacemaker amplification until > 2/3 forms a Timeout Certificate (TC) at 3*${DELTA_MS} + ${VOTE_PACE_MS} + ${LOCAL_PROCESSING_MS} = ${ROUND_TIMEOUT_MS}ms.`,
    watchFor:
      'Watch the > 1/3 honest amplification line trigger first, then the > 2/3 TC seal capture the highest HighExtend across validators.',
  },
  {
    id: 'tail-fork-repropose',
    shortLabel: 'Tail-Fork Guard',
    name: 'Tail-Fork Tip Re-Proposal',
    badge: 'RE-PROPOSE',
    badgeTone: 'accent',
    summary:
      'TC.high_extend points to a surviving Tip(B). Because the next leader holds coherent B, MonadBFT forces re-proposal with proposal_round = r, block_round = r-1 and skips vote_pace.',
    watchFor:
      'See the surviving Tip carried forward instead of forked away, preserving liveness without dropping committed user transactions.',
  },
  {
    id: 'nec-recovery',
    shortLabel: 'NEC Recovery',
    name: 'RoundRecovery & NEC',
    badge: 'NEC > 2/3',
    badgeTone: 'danger',
    summary:
      'TC.high_extend references an unavailable Tip. The leader broadcasts RoundRecoveryMessage, validators lock Safety::no_endorse, and > 2/3 NoEndorsementMessages forge an NEC for a fresh block.',
    watchFor:
      'Track Safety::no_endorse locking on validators before > 2/3 NEC unlocks a clean proposal extending TC.high_extend.qc().',
  },
  {
    id: 'non-consecutive-pause',
    shortLabel: '2-Chain Pause',
    name: 'Non-Consecutive Commit Pause',
    badge: 'PAUSED',
    badgeTone: 'warning',
    summary:
      'A QC forms after a skipped round, so qc.round != parent_qc.round + 1. Voting succeeds, yet QuorumCertificate::get_committable_id pauses finality until two consecutive QCs appear.',
    watchFor:
      'Observe > 2/3 QC succeeding while the 2-chain commit rule stays paused until the next consecutive round restores finality.',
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
    note: 'Consecutive QC(r) + QC(r-1) commits B(r-1) in 2 rounds (~600ms) while EVM executes seq_num - 3.',
    keeperCallout: 'Two consecutive QCs! B(r-1) is finalized and seq_num - 3 settled.',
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
    note: `Leader stalled; > 1/3 remote timeouts amplify PhaseHonest::Zero -> One and > 2/3 seals TC at ${ROUND_TIMEOUT_MS}ms.`,
    keeperCallout: 'Pacemaker hit 700ms! > 1/3 amplified timeouts into a > 2/3 TC.',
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
    note: 'TC.high_extend = Tip(B) is coherent: leader re-proposes B with last_round_tc and fast post-timeout voting skips vote_pace.',
    keeperCallout: 'Tail-fork blocked! Surviving Tip re-proposed with last_round_tc.',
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
    note: 'Tip unavailable: RoundRecoveryMessage locks Safety::no_endorse and > 2/3 NEC unlocks a fresh proposal on TC.high_extend.qc().',
    keeperCallout: 'Safety::no_endorse locked! > 2/3 NEC cleared a fresh proposal.',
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
    note: 'QC(r) formed on parent_qc(r-2): non-consecutive rounds pause 2-chain finality until QC(r+1) lands consecutively.',
    keeperCallout: 'QC formed, but qc.round != parent_qc.round + 1. Finality paused!',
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

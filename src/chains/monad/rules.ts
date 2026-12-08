import {
  EXECUTION_DELAY,
  MONAD_VALIDATORS,
  TOTAL_VALIDATOR_STAKE,
} from './constants.ts';

export type HighExtendKind = 'QC' | 'TIP';

export interface HighExtend {
  readonly kind: HighExtendKind;
  readonly round: number;
}

export type RecoveryAction =
  | 'REPROPOSE_TIP'
  | 'AWAIT_NEC'
  | 'FRESH_WITH_NEC'
  | 'FRESH_NO_TIP';

export function superMajorityThreshold(totalStake: number): number {
  if (totalStake <= 0) {
    return 1;
  }
  return Math.floor((totalStake * 2) / 3) + 1;
}

export function honestVoteThreshold(totalStake: number): number {
  if (totalStake <= 0) {
    return 1;
  }
  return Math.floor(totalStake / 3) + 1;
}

export function hasSuperMajorityVotes(
  voterStake: number,
  totalStake: number,
): boolean {
  if (totalStake <= 0) {
    return false;
  }
  return voterStake >= superMajorityThreshold(totalStake);
}

export function hasHonestVote(voterStake: number, totalStake: number): boolean {
  if (totalStake <= 0) {
    return false;
  }
  return voterStake >= honestVoteThreshold(totalStake);
}

export function computeRoundTimeoutMs(
  deltaMs: number,
  votePaceMs: number,
  localProcessingMs: number,
): number {
  return 3 * deltaMs + votePaceMs + localProcessingMs;
}

export function shouldSkipVotePace(
  parentBlockRound: number,
  proposalRound: number,
): boolean {
  return parentBlockRound + 1 !== proposalRound;
}

export function getCommittableRound(
  qcRound: number,
  parentQcRound: number,
): number | null {
  if (parentQcRound < 0) {
    return null;
  }
  return qcRound === parentQcRound + 1 ? parentQcRound : null;
}

export function compareHighExtend(a: HighExtend, b: HighExtend): -1 | 0 | 1 {
  if (a.round !== b.round) {
    return a.round > b.round ? 1 : -1;
  }
  if (a.kind === b.kind) {
    return 0;
  }
  return a.kind === 'QC' ? 1 : -1;
}

export function pickHighestExtend(
  candidates: readonly HighExtend[],
): HighExtend | null {
  let best: HighExtend | null = null;
  for (const candidate of candidates) {
    if (best === null || compareHighExtend(candidate, best) > 0) {
      best = candidate;
    }
  }
  return best;
}

export function resolveRecoveryAction(
  tcHighExtendKind: HighExtendKind,
  leaderHasCoherentTip: boolean,
  necFormed: boolean,
): RecoveryAction {
  if (tcHighExtendKind === 'QC') {
    return 'FRESH_NO_TIP';
  }
  if (leaderHasCoherentTip) {
    return 'REPROPOSE_TIP';
  }
  return necFormed ? 'FRESH_WITH_NEC' : 'AWAIT_NEC';
}

export function getExecutedSeqNum(seqNum: number): number {
  return Math.max(0, seqNum - EXECUTION_DELAY);
}

export function selectWeightedLeaderIndex(
  round: number,
  seed: number,
): number {
  let state = (Math.imul(round + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b)) >>> 0;
  state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0;
  state = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0;
  const roll = ((state ^ (state >>> 15)) >>> 0) % TOTAL_VALIDATOR_STAKE;

  let cumulative = 0;
  for (const validator of MONAD_VALIDATORS) {
    cumulative += validator.stake;
    if (roll < cumulative) {
      return validator.index;
    }
  }
  return 0;
}

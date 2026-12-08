import {
  CABINET_VALIDATOR_COUNT,
  DIFF_INTURN,
  DIFF_NOTURN,
  FERMI_TURN_LENGTH,
  K_ANCESTOR_GENERATION_DEPTH,
  LORENTZ_INITIAL_BACKOFF_MS,
  WIGGLE_TIME_MS,
} from './constants.ts';

export type ParliaDifficulty = typeof DIFF_INTURN | typeof DIFF_NOTURN;

export interface FastFinalityResult {
  readonly justified: boolean;
  readonly finalizedNumber: number | null;
  readonly quorumRequired: number;
  readonly withinDepth: boolean;
}

export interface ForkChoiceHeader {
  readonly number: number;
  readonly justifiedNumber: number;
  readonly totalDifficulty: number;
  readonly timestampMs?: number;
}

export interface VoteData {
  readonly sourceNumber: number;
  readonly sourceHash: string;
  readonly targetNumber: number;
  readonly targetHash: string;
}

export type MaliciousVoteKind = 'NONE' | 'DOUBLE_VOTE' | 'SURROUND_VOTE';

export interface SignedHeaderEvidence {
  readonly number: number;
  readonly parentHash: string;
  readonly coinbase: string;
  readonly hash: string;
}

export function fastFinalityQuorum(validatorCount: number): number {
  if (!Number.isFinite(validatorCount) || validatorCount <= 0) {
    return 0;
  }
  return Math.ceil((Math.floor(validatorCount) * 2) / 3);
}

export function inTurnValidatorIndex(
  blockNumber: number,
  validatorCount: number = CABINET_VALIDATOR_COUNT,
  turnLength: number = FERMI_TURN_LENGTH,
): number {
  if (validatorCount <= 0 || turnLength <= 0) {
    return 0;
  }
  const normalizedBlock = Math.max(0, Math.floor(blockNumber));
  const turnIndex = Math.floor((normalizedBlock + 1) / turnLength);
  return ((turnIndex % validatorCount) + validatorCount) % validatorCount;
}

export function minerHistoryCheckLen(
  validatorCount: number = CABINET_VALIDATOR_COUNT,
  turnLength: number = FERMI_TURN_LENGTH,
): number {
  if (validatorCount <= 0 || turnLength <= 0) {
    return 0;
  }
  return (Math.floor(validatorCount / 2) + 1) * turnLength - 1;
}

export function blockDifficulty(isInTurn: boolean): ParliaDifficulty {
  return isInTurn ? DIFF_INTURN : DIFF_NOTURN;
}

export function computeBackoffMs(
  isInTurn: boolean,
  inTurnSignedRecently: boolean,
  backupStep: number,
): number {
  if (isInTurn) {
    return 0;
  }
  const step = Math.max(0, Math.floor(backupStep));
  if (inTurnSignedRecently) {
    if (step === 0) {
      return 0;
    }
    return LORENTZ_INITIAL_BACKOFF_MS + (step - 1) * WIGGLE_TIME_MS;
  }
  return LORENTZ_INITIAL_BACKOFF_MS + step * WIGGLE_TIME_MS;
}

export function evaluateFastFinality(
  sourceNumber: number,
  targetNumber: number,
  votesCount: number,
  validatorCount: number = CABINET_VALIDATOR_COUNT,
  inclusionDepth: number = 1,
): FastFinalityResult {
  const quorumRequired = fastFinalityQuorum(validatorCount);
  const withinDepth =
    Number.isInteger(inclusionDepth) &&
    inclusionDepth >= 1 &&
    inclusionDepth <= K_ANCESTOR_GENERATION_DEPTH;
  const validRange = targetNumber > sourceNumber;
  const justified =
    quorumRequired > 0 && validRange && withinDepth && votesCount >= quorumRequired;
  const finalizedNumber =
    justified && sourceNumber + 1 === targetNumber ? sourceNumber : null;

  return {
    justified,
    finalizedNumber,
    quorumRequired,
    withinDepth,
  };
}

export function reorgNeededWithFastFinality(
  local: ForkChoiceHeader,
  extern: ForkChoiceHeader,
): boolean {
  if (extern.justifiedNumber !== local.justifiedNumber) {
    return extern.justifiedNumber > local.justifiedNumber;
  }
  if (extern.totalDifficulty !== local.totalDifficulty) {
    return extern.totalDifficulty > local.totalDifficulty;
  }
  if (extern.number !== local.number) {
    return extern.number < local.number;
  }
  if (
    extern.timestampMs !== undefined &&
    local.timestampMs !== undefined &&
    extern.timestampMs !== local.timestampMs
  ) {
    return extern.timestampMs < local.timestampMs;
  }
  return false;
}

export function detectMaliciousVote(v1: VoteData, v2: VoteData): MaliciousVoteKind {
  if (v1.targetNumber === v2.targetNumber && v1.targetHash !== v2.targetHash) {
    return 'DOUBLE_VOTE';
  }
  const v1SurroundedByV2 =
    v1.targetNumber < v2.targetNumber && v1.sourceNumber > v2.sourceNumber;
  const v2SurroundedByV1 =
    v1.targetNumber > v2.targetNumber && v1.sourceNumber < v2.sourceNumber;
  if (v1SurroundedByV2 || v2SurroundedByV1) {
    return 'SURROUND_VOTE';
  }
  return 'NONE';
}

export function detectDoubleSign(
  h1: SignedHeaderEvidence,
  h2: SignedHeaderEvidence,
): boolean {
  return (
    h1.number === h2.number &&
    h1.parentHash === h2.parentHash &&
    h1.coinbase === h2.coinbase &&
    h1.hash !== h2.hash
  );
}

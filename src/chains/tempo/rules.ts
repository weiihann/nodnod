import {
  COMMITTEE_SIZE,
  SKIP_TIMEOUT_MS,
  TEMPO_EPOCH_LENGTH,
  TEMPO_T1_GENERAL_GAS_LIMIT,
} from './constants.ts';

export type SimplexTimeoutViolation =
  | 'NON_FINITE'
  | 'LEADER_NOT_POSITIVE'
  | 'RETRY_NOT_POSITIVE'
  | 'LEADER_NOT_LESS_THAN_CERT'
  | 'CERT_NOT_LESS_THAN_SKIP'
  | 'RETRY_NOT_LESS_THAN_SKIP';

export interface SimplexTimeoutValidation {
  readonly valid: boolean;
  readonly violations: readonly SimplexTimeoutViolation[];
}

export type SimplexVote =
  | {
      readonly kind: 'NOTARIZE';
      readonly validatorId: string;
      readonly view: number;
      readonly payloadHash: string;
    }
  | {
      readonly kind: 'FINALIZE';
      readonly validatorId: string;
      readonly view: number;
      readonly payloadHash: string;
    }
  | {
      readonly kind: 'NULLIFY';
      readonly validatorId: string;
      readonly view: number;
    };

export type SimplexFaultKind =
  | 'NONE'
  | 'CONFLICTING_NOTARIZE'
  | 'CONFLICTING_FINALIZE'
  | 'NULLIFY_FINALIZE';

export interface PaymentLaneGasAllocation {
  readonly blockGasLimit: number;
  readonly generalGasCap: number;
  readonly generalGasUsed: number;
  readonly paymentLaneGasReserved: number;
  readonly generalGasPct: number;
  readonly paymentLanePct: number;
  readonly generalCapReached: boolean;
}

export type DkgEpochPhase =
  | 'EARLY_DEALING'
  | 'VERIFYING'
  | 'BOUNDARY_OUTCOME';

export function maxFaults(n: number): number {
  if (!Number.isFinite(n) || n <= 0) {
    return 0;
  }
  return Math.floor((Math.floor(n) - 1) / 3);
}

export function simplexQuorum(n: number): number {
  if (!Number.isFinite(n) || n <= 0) {
    return 0;
  }
  const count = Math.floor(n);
  return count - maxFaults(count);
}

export function hasSimplexQuorum(
  votes: number,
  committeeSize: number,
): boolean {
  if (!Number.isFinite(votes) || !Number.isFinite(committeeSize) || committeeSize <= 0) {
    return false;
  }
  return votes >= simplexQuorum(committeeSize);
}

export function validateSimplexTimeouts(
  leaderMs: number,
  certMs: number,
  retryMs: number,
  skipMs: number,
): SimplexTimeoutValidation {
  const violations: SimplexTimeoutViolation[] = [];

  if (
    !Number.isFinite(leaderMs) ||
    !Number.isFinite(certMs) ||
    !Number.isFinite(retryMs) ||
    !Number.isFinite(skipMs)
  ) {
    return { valid: false, violations: ['NON_FINITE'] };
  }

  if (leaderMs <= 0) {
    violations.push('LEADER_NOT_POSITIVE');
  }
  if (retryMs <= 0) {
    violations.push('RETRY_NOT_POSITIVE');
  }
  if (!(leaderMs < certMs)) {
    violations.push('LEADER_NOT_LESS_THAN_CERT');
  }
  if (!(certMs < skipMs)) {
    violations.push('CERT_NOT_LESS_THAN_SKIP');
  }
  if (!(retryMs < skipMs)) {
    violations.push('RETRY_NOT_LESS_THAN_SKIP');
  }

  return {
    valid: violations.length === 0,
    violations,
  };
}

export function canCastFinalize(
  hasNotarization: boolean,
  certifiedOk: boolean,
  alreadyNullified: boolean,
  sawEquivocation: boolean,
): boolean {
  return hasNotarization && certifiedOk && !alreadyNullified && !sawEquivocation;
}

interface ValidatorViewVoteRecord {
  readonly notarizePayloads: Set<string>;
  readonly finalizePayloads: Set<string>;
  nullified: boolean;
}

export function detectSimplexFault(
  votes: readonly SimplexVote[],
): SimplexFaultKind {
  const records = new Map<string, ValidatorViewVoteRecord>();

  for (const vote of votes) {
    const key = `${vote.validatorId}@${vote.view}`;
    let record = records.get(key);
    if (record === undefined) {
      record = {
        notarizePayloads: new Set<string>(),
        finalizePayloads: new Set<string>(),
        nullified: false,
      };
      records.set(key, record);
    }

    switch (vote.kind) {
      case 'NOTARIZE':
        record.notarizePayloads.add(vote.payloadHash);
        break;
      case 'FINALIZE':
        record.finalizePayloads.add(vote.payloadHash);
        break;
      case 'NULLIFY':
        record.nullified = true;
        break;
    }
  }

  let detected: SimplexFaultKind = 'NONE';
  for (const record of records.values()) {
    if (record.nullified && record.finalizePayloads.size > 0) {
      return 'NULLIFY_FINALIZE';
    }
    if (record.finalizePayloads.size > 1) {
      detected = 'CONFLICTING_FINALIZE';
    } else if (
      record.notarizePayloads.size > 1 &&
      detected === 'NONE'
    ) {
      detected = 'CONFLICTING_NOTARIZE';
    }
  }

  return detected;
}

export function computePaymentLaneGas(
  blockGasLimit: number,
  generalGasUsed: number,
): PaymentLaneGasAllocation {
  const safeLimit = Number.isFinite(blockGasLimit)
    ? Math.max(0, Math.floor(blockGasLimit))
    : 0;
  const safeRequestedGeneral = Number.isFinite(generalGasUsed)
    ? Math.max(0, Math.floor(generalGasUsed))
    : 0;
  const generalGasCap = Math.min(safeLimit, TEMPO_T1_GENERAL_GAS_LIMIT);
  const acceptedGeneral = Math.min(safeRequestedGeneral, generalGasCap);
  const paymentLaneGasReserved = Math.max(0, safeLimit - acceptedGeneral);

  const generalGasPct =
    safeLimit === 0 ? 0 : Math.round((acceptedGeneral / safeLimit) * 100);
  const paymentLanePct =
    safeLimit === 0 ? 0 : Math.round((paymentLaneGasReserved / safeLimit) * 100);

  return {
    blockGasLimit: safeLimit,
    generalGasCap,
    generalGasUsed: acceptedGeneral,
    paymentLaneGasReserved,
    generalGasPct,
    paymentLanePct,
    generalCapReached:
      generalGasCap > 0 && safeRequestedGeneral >= generalGasCap,
  };
}

export function shouldSkipInactiveLeader(
  silentMs: number,
  skipTimeoutMs: number = SKIP_TIMEOUT_MS,
): boolean {
  if (!Number.isFinite(silentMs) || !Number.isFinite(skipTimeoutMs)) {
    return false;
  }
  return silentMs >= skipTimeoutMs;
}

export function selectVrfLeaderIndex(
  view: number,
  seed: number,
  committeeSize: number = COMMITTEE_SIZE,
): number {
  if (committeeSize <= 1) {
    return 0;
  }
  let state =
    (Math.imul(view + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b)) >>> 0;
  state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0;
  state = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0;
  return ((state ^ (state >>> 15)) >>> 0) % committeeSize;
}

export function computeVrfSeedHex(view: number, seed: number): string {
  let state =
    (Math.imul(view + 7, 0x7f4a7c15) ^ Math.imul(seed + 13, 0x94d049bb)) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0;
  state = (state ^ (state >>> 16)) >>> 0;
  return `0x${state.toString(16).padStart(8, '0')}`;
}

export function resolveDkgEpochPhase(
  blockInEpoch: number,
  epochLength: number = TEMPO_EPOCH_LENGTH,
): DkgEpochPhase {
  if (epochLength <= 0) {
    return 'BOUNDARY_OUTCOME';
  }
  const normalized = ((Math.floor(blockInEpoch) % epochLength) + epochLength) % epochLength;
  if (normalized >= epochLength - 1) {
    return 'BOUNDARY_OUTCOME';
  }
  if (normalized < Math.floor(epochLength / 2)) {
    return 'EARLY_DEALING';
  }
  return 'VERIFYING';
}

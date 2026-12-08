import {
  DATA_SHREDS_THRESHOLD,
  FAST_FINALIZE_THRESHOLD_PCT,
  MAX_FALLBACK_BLOCKS,
  NOTAR_FALLBACK_THRESHOLD_PCT,
  SAFE_TO_NOTAR_COMBINED_MIN_NOTAR_PCT,
  SAFE_TO_NOTAR_COMBINED_TOTAL_PCT,
  SAFE_TO_NOTAR_DIRECT_PCT,
  SAFE_TO_SKIP_THRESHOLD_PCT,
  SHREDS_PER_SLICE,
  SKIP_THRESHOLD_PCT,
  SLOW_FINALIZE_THRESHOLD_PCT,
  SLOW_NOTARIZE_THRESHOLD_PCT,
  STANDSTILL_BACKOFF_BASE,
  STANDSTILL_MAX_TIMEOUT_MS,
} from './constants.ts';

export type VotorRound1Outcome =
  | 'FAST_FINALIZED'
  | 'NOTARIZED'
  | 'SKIPPED'
  | 'SPLIT';

export type VotorRound2Outcome = 'FINALIZED_SLOW' | 'PENDING';

export type VotorCertificateType =
  | 'FinalizeFast'
  | 'Notarize'
  | 'Finalize'
  | 'Skip'
  | 'NotarizeFallback'
  | 'None';

export interface VotorResolutionInput {
  readonly shredsReceived: number;
  readonly notarPct: number;
  readonly skipPct: number;
  readonly finalVotePct: number;
  readonly fallbackNotarPct: number;
  readonly fallbackSkipPct: number;
  readonly maxNotarBlockPct: number;
  readonly totalNotarPct: number;
  readonly fallbackBlocksCount: number;
}

export interface VotorResolution {
  readonly sliceDecoded: boolean;
  readonly round1: VotorRound1Outcome;
  readonly round2: VotorRound2Outcome;
  readonly safeToNotar: boolean;
  readonly safeToSkip: boolean;
  readonly notarFallbackReached: boolean;
  readonly skipFallbackReached: boolean;
  readonly certificate: VotorCertificateType;
  readonly finalized: boolean;
  readonly skipped: boolean;
}

export function evaluateVotorRound1(
  notarPct: number,
  skipPct: number,
): VotorRound1Outcome {
  if (notarPct >= FAST_FINALIZE_THRESHOLD_PCT) {
    return 'FAST_FINALIZED';
  }
  if (notarPct >= SLOW_NOTARIZE_THRESHOLD_PCT) {
    return 'NOTARIZED';
  }
  if (skipPct >= SKIP_THRESHOLD_PCT) {
    return 'SKIPPED';
  }
  return 'SPLIT';
}

export function evaluateVotorRound2(
  notarized: boolean,
  finalVotePct: number,
): VotorRound2Outcome {
  if (notarized && finalVotePct >= SLOW_FINALIZE_THRESHOLD_PCT) {
    return 'FINALIZED_SLOW';
  }
  return 'PENDING';
}

export function isSafeToNotar(notarPct: number, skipPct: number): boolean {
  if (notarPct >= SAFE_TO_NOTAR_DIRECT_PCT) {
    return true;
  }
  return (
    notarPct >= SAFE_TO_NOTAR_COMBINED_MIN_NOTAR_PCT &&
    skipPct + notarPct >= SAFE_TO_NOTAR_COMBINED_TOTAL_PCT
  );
}

export function isSafeToSkip(
  skipPct: number,
  totalNotarPct: number,
  maxNotarBlockPct: number,
): boolean {
  return skipPct + totalNotarPct - maxNotarBlockPct >= SAFE_TO_SKIP_THRESHOLD_PCT;
}

export function canReconstructSlice(shredsReceived: number): boolean {
  const clamped = Math.max(0, Math.min(SHREDS_PER_SLICE, shredsReceived));
  return clamped >= DATA_SHREDS_THRESHOLD;
}

export function computeStandstillTimeoutMs(
  baseMs: number,
  windowsSinceStandstill: number,
): number {
  const safeBase = Math.max(0, baseMs);
  const safeWindows = Math.max(0, windowsSinceStandstill);
  const scaled = Math.round(
    safeBase * Math.pow(STANDSTILL_BACKOFF_BASE, safeWindows),
  );
  return Math.min(STANDSTILL_MAX_TIMEOUT_MS, scaled);
}

export function resolveVotorOutcome(input: VotorResolutionInput): VotorResolution {
  const sliceDecoded = canReconstructSlice(input.shredsReceived);
  const round1 = evaluateVotorRound1(input.notarPct, input.skipPct);
  const round2 = evaluateVotorRound2(
    round1 === 'NOTARIZED',
    input.finalVotePct,
  );
  const safeToNotar = isSafeToNotar(input.notarPct, input.skipPct);
  const safeToSkip = isSafeToSkip(
    input.skipPct,
    input.totalNotarPct,
    input.maxNotarBlockPct,
  );
  const withinFallbackCap =
    input.fallbackBlocksCount > 0 &&
    input.fallbackBlocksCount <= MAX_FALLBACK_BLOCKS;
  const notarFallbackReached =
    round1 === 'SPLIT' &&
    safeToNotar &&
    withinFallbackCap &&
    input.notarPct + input.fallbackNotarPct >= NOTAR_FALLBACK_THRESHOLD_PCT;
  const skipFallbackReached =
    round1 === 'SPLIT' &&
    safeToSkip &&
    input.skipPct + input.fallbackSkipPct >= SKIP_THRESHOLD_PCT;

  let certificate: VotorCertificateType = 'None';
  if (round1 === 'FAST_FINALIZED') {
    certificate = 'FinalizeFast';
  } else if (round2 === 'FINALIZED_SLOW') {
    certificate = 'Finalize';
  } else if (round1 === 'NOTARIZED') {
    certificate = 'Notarize';
  } else if (round1 === 'SKIPPED' || skipFallbackReached) {
    certificate = 'Skip';
  } else if (notarFallbackReached) {
    certificate = 'NotarizeFallback';
  }

  return {
    sliceDecoded,
    round1,
    round2,
    safeToNotar,
    safeToSkip,
    notarFallbackReached,
    skipFallbackReached,
    certificate,
    finalized: certificate === 'FinalizeFast' || certificate === 'Finalize',
    skipped: certificate === 'Skip',
  };
}

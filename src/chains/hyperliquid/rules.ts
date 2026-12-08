import {
  HYPEREVM_BIG_BLOCK_MS,
  HYPEREVM_SMALL_BLOCK_MS,
  HYPERLIQUID_VALIDATORS,
  RESPONSIVE_RTT_MULTIPLIER,
  TOTAL_VALIDATOR_STAKE,
} from './constants.ts';

export interface HyperEvmBlockTriggers {
  readonly smallBlock: boolean;
  readonly bigBlock: boolean;
}

export function hyperQuorumThreshold(totalStake: number): number {
  if (totalStake <= 0) {
    return 1;
  }
  return Math.floor((totalStake * 2) / 3) + 1;
}

export function hasHyperQuorum(
  votedStake: number,
  totalStake: number,
): boolean {
  if (totalStake <= 0) {
    return false;
  }
  return votedStake > Math.floor((totalStake * 2) / 3);
}

export function evaluateTwoChainCommit(
  childQcRound: number,
  grandchildQcRound: number,
  childParentQcRound: number = childQcRound - 1,
): number | null {
  if (childQcRound < 1) {
    return null;
  }
  if (grandchildQcRound !== childQcRound + 1) {
    return null;
  }
  if (childParentQcRound !== childQcRound - 1) {
    return null;
  }
  return childParentQcRound;
}

export function computeResponsiveRoundMs(
  networkRttMs: number,
  stalled: boolean,
  timeoutMs: number,
): number {
  const safeTimeout = Math.max(0, Math.round(timeoutMs));
  if (stalled) {
    return safeTimeout;
  }
  const safeRtt = Math.max(0, networkRttMs);
  const responsiveMs = Math.round(safeRtt * RESPONSIVE_RTT_MULTIPLIER);
  return Math.min(safeTimeout, responsiveMs);
}

export function nextExecutionHeight(
  currentHeight: number,
  txCount: number,
): number {
  return txCount > 0 ? currentHeight + 1 : currentHeight;
}

export function evaluateHeartbeatJail(
  jailVotesStake: number,
  totalStake: number,
): boolean {
  return hasHyperQuorum(jailVotesStake, totalStake);
}

export function triggeredHyperEvmBlocks(
  prevTimeMs: number,
  nextTimeMs: number,
): HyperEvmBlockTriggers {
  if (nextTimeMs <= prevTimeMs) {
    return { smallBlock: false, bigBlock: false };
  }
  const smallBlock =
    Math.floor(nextTimeMs / HYPEREVM_SMALL_BLOCK_MS) >
    Math.floor(prevTimeMs / HYPEREVM_SMALL_BLOCK_MS);
  const bigBlock =
    Math.floor(nextTimeMs / HYPEREVM_BIG_BLOCK_MS) >
    Math.floor(prevTimeMs / HYPEREVM_BIG_BLOCK_MS);
  return { smallBlock, bigBlock };
}

export function selectStakeWeightedProposerIndex(
  round: number,
  seed: number,
  jailedIndex: number | null = null,
): number {
  const activeValidators =
    jailedIndex === null
      ? HYPERLIQUID_VALIDATORS
      : HYPERLIQUID_VALIDATORS.filter(
          (validator) => validator.index !== jailedIndex,
        );

  const pool =
    activeValidators.length > 0 ? activeValidators : HYPERLIQUID_VALIDATORS;
  const totalPoolStake =
    jailedIndex === null
      ? TOTAL_VALIDATOR_STAKE
      : pool.reduce((sum, validator) => sum + validator.stake, 0);

  let state =
    (Math.imul(round + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b)) >>> 0;
  state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0;
  state = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0;
  const roll = ((state ^ (state >>> 15)) >>> 0) % Math.max(1, totalPoolStake);

  let cumulative = 0;
  for (const validator of pool) {
    cumulative += validator.stake;
    if (roll < cumulative) {
      return validator.index;
    }
  }
  return pool[0]?.index ?? 0;
}

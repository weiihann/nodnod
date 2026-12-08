import { MAX_LANE_RANGE_IN_PROPOSAL, SEI_VALIDATORS } from './constants.ts';

export interface LaneRange {
  readonly first: number;
  readonly next: number;
  readonly count: number;
  readonly clamped: boolean;
  readonly backlogRemaining: number;
}

export interface LaneTx {
  readonly hash: string;
  readonly tipGwei: number;
}

export interface LaneMergeInput {
  readonly replicaIndex: number;
  readonly laneName: string;
  readonly txs: readonly LaneTx[];
}

export interface MergedLaneSummary {
  readonly replicaIndex: number;
  readonly laneName: string;
  readonly maxTipGwei: number;
  readonly includedCount: number;
  readonly duplicateCount: number;
}

export interface MergedTx {
  readonly hash: string;
  readonly tipGwei: number;
  readonly sourceReplicaIndex: number;
  readonly sourceLaneName: string;
}

export interface LaneMergeResult {
  readonly orderedLanes: readonly MergedLaneSummary[];
  readonly orderedTxs: readonly MergedTx[];
  readonly droppedDuplicateHashes: readonly string[];
}

export function faultyStake(totalWeight: number): number {
  if (totalWeight <= 0) {
    return 0;
  }
  return Math.floor((totalWeight - 1) / 3);
}

export function lanePoaQuorum(totalWeight: number): number {
  if (totalWeight <= 0) {
    return 1;
  }
  return faultyStake(totalWeight) + 1;
}

export function cutBftQuorum(totalWeight: number): number {
  if (totalWeight <= 0) {
    return 1;
  }
  return totalWeight - faultyStake(totalWeight);
}

export function hasLanePoaQuorum(
  voteWeight: number,
  totalWeight: number,
): boolean {
  if (totalWeight <= 0) {
    return false;
  }
  return voteWeight >= lanePoaQuorum(totalWeight);
}

export function hasCutBftQuorum(
  voteWeight: number,
  totalWeight: number,
): boolean {
  if (totalWeight <= 0) {
    return false;
  }
  return voteWeight >= cutBftQuorum(totalWeight);
}

export function canFastCommitPaper(
  prepareWeight: number,
  totalWeight: number,
): boolean {
  if (totalWeight <= 0) {
    return false;
  }
  return prepareWeight >= totalWeight;
}

export function clampLaneRange(
  firstSeq: number,
  tipSeq: number,
  maxRange: number = MAX_LANE_RANGE_IN_PROPOSAL,
): LaneRange {
  const safeFirst = Math.max(0, Math.floor(firstSeq));
  const safeTip = Math.max(safeFirst, Math.floor(tipSeq));
  const safeCap = Math.max(0, Math.floor(maxRange));
  const available = safeTip - safeFirst;
  const count = Math.min(available, safeCap);
  const next = safeFirst + count;
  const backlogRemaining = available - count;

  return {
    first: safeFirst,
    next,
    count,
    clamped: backlogRemaining > 0,
    backlogRemaining,
  };
}

export function mergeLanesByTipPriority(
  lanes: readonly LaneMergeInput[],
): LaneMergeResult {
  const annotated = lanes.map((lane) => {
    let maxTip = -Infinity;
    for (const tx of lane.txs) {
      if (tx.tipGwei > maxTip) {
        maxTip = tx.tipGwei;
      }
    }
    return {
      lane,
      maxTipForSort: maxTip,
      displayMaxTip: maxTip === -Infinity ? 0 : maxTip,
    };
  });

  annotated.sort((a, b) => {
    if (a.maxTipForSort !== b.maxTipForSort) {
      return b.maxTipForSort > a.maxTipForSort ? 1 : -1;
    }
    return a.lane.replicaIndex - b.lane.replicaIndex;
  });

  const seenHashes = new Set<string>();
  const orderedLanes: MergedLaneSummary[] = [];
  const orderedTxs: MergedTx[] = [];
  const droppedDuplicateHashes: string[] = [];

  for (const item of annotated) {
    let includedCount = 0;
    let duplicateCount = 0;

    for (const tx of item.lane.txs) {
      if (seenHashes.has(tx.hash)) {
        duplicateCount += 1;
        droppedDuplicateHashes.push(tx.hash);
        continue;
      }
      seenHashes.add(tx.hash);
      includedCount += 1;
      orderedTxs.push({
        hash: tx.hash,
        tipGwei: tx.tipGwei,
        sourceReplicaIndex: item.lane.replicaIndex,
        sourceLaneName: item.lane.laneName,
      });
    }

    orderedLanes.push({
      replicaIndex: item.lane.replicaIndex,
      laneName: item.lane.laneName,
      maxTipGwei: item.displayMaxTip,
      includedCount,
      duplicateCount,
    });
  }

  return {
    orderedLanes,
    orderedTxs,
    droppedDuplicateHashes,
  };
}

export function selectCutLeaderIndex(view: number, seed: number): number {
  const count = SEI_VALIDATORS.length;
  const raw = (view + seed) % count;
  return (raw + count) % count;
}

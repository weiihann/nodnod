import type { ProtocolScenario } from '../../core/protocol.ts';
import type { MaliciousVoteKind } from './rules.ts';

export type BscScenarioId =
  | 'live-loop'
  | 'happy-fast-finality'
  | 'noturn-wiggle'
  | 'turn-streak-bep590'
  | 'justified-beats-td'
  | 'epoch-slash';

export type BscScenarioArchetype = Exclude<BscScenarioId, 'live-loop'>;

export interface BscRoundBlueprint {
  readonly archetype: BscScenarioArchetype;
  readonly isInTurn: boolean;
  readonly inTurnSignedRecently: boolean;
  readonly backupStep: number;
  readonly realBlockDurationMs: number;
  readonly blsVotes: number;
  readonly inclusionDepth: number;
  readonly consecutiveJustified: boolean;
  readonly hasCompetingHigherTdFork: boolean;
  readonly competingTdDelta: number;
  readonly isEpochBoundary: boolean;
  readonly turnStreakOffset: number;
  readonly maliciousVoteKind: MaliciousVoteKind;
  readonly faultyProducerIndex: number | null;
  readonly keeperCallout: string;
  readonly scenarioNote: string;
}

export const BSC_SCENARIOS: readonly ProtocolScenario[] = [
  {
    id: 'live-loop',
    shortLabel: 'Live',
    name: 'Live Fermi 450ms Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Cycles continuously through Fermi 450ms in-turn fast finality, Lorentz wiggle backup, BEP-590 ancestor depth, justified-beats-TD reorgs, and Maxwell epoch rotation.',
    watchFor:
      'Watch DIFF=2 vs DIFF=1 bars, the 14/21 BLS VotePool threshold, and two-block ~900ms finalization.',
  },
  {
    id: 'happy-fast-finality',
    shortLabel: 'Fast Final',
    name: 'In-Turn Fast Finality (450ms)',
    badge: 'FINALIZED',
    badgeTone: 'positive',
    summary:
      'The in-turn Cabinet validator seals immediately with DIFF_INTURN = 2 (0ms backoff). 18/21 BLS votes justify T and finalize T-1 in ~900ms.',
    watchFor:
      'Watch 0ms backoff, 14/21 quorum crossing, depth 1 attestation inclusion, and consecutive source+1 === target finalization.',
  },
  {
    id: 'noturn-wiggle',
    shortLabel: 'Wiggle',
    name: 'Out-of-Turn Lorentz Wiggle',
    badge: 'DIFF=1',
    badgeTone: 'warning',
    summary:
      'The scheduled in-turn Cabinet node misses its turn. A backup validator waits lorentzInitialBackOffTime (2000ms) + wiggle and seals a DIFF_NOTURN = 1 block.',
    watchFor:
      'Watch the real-time clock stretch to 2450ms (2000ms backoff + 450ms interval) while DIFF=1 still achieves 14/21 BLS justification.',
  },
  {
    id: 'turn-streak-bep590',
    shortLabel: 'BEP-590',
    name: '16-Block Turn & BEP-590 Depth 3',
    badge: 'DEPTH 3/3',
    badgeTone: 'accent',
    summary:
      'One validator runs a 16-block consecutive turn streak while a delayed VoteAttestation lands at kAncestorGenerationDepth = 3 and BEP-524 prunes Recents.',
    watchFor:
      'Watch the BEP-590 depth meter hit 3 of 3 (max allowed before rejection at depth 4) and the 16-pip Turn streak progress.',
  },
  {
    id: 'justified-beats-td',
    shortLabel: 'Just > TD',
    name: 'Justified Height Beats Higher TD',
    badge: 'REORG',
    badgeTone: 'warning',
    summary:
      'An external branch with lower TotalDifficulty carries a higher BLS justifiedNumber than the local higher-TD fork. ReorgNeededWithFastFinality switches immediately.',
    watchFor:
      'Watch the fork-choice graph choose the justified branch even though the competing branch has higher cumulative TotalDifficulty.',
  },
  {
    id: 'epoch-slash',
    shortLabel: 'Epoch/Slash',
    name: '1000-Block Epoch & Vote Slashing',
    badge: 'SLASHED',
    badgeTone: 'danger',
    summary:
      'At a 1000-block Maxwell epoch boundary (21 Cabinet rotated from 45 elected), VoteManager.UnderRules catches a DoubleVote equivocator and emits slash evidence.',
    watchFor:
      'Watch the faulty validator flagged for DoubleVote while the remaining honest Cabinet still hits >= 14/21 and finalizes the epoch block.',
  },
];

const LIVE_LOOP_ROTATION: readonly BscScenarioArchetype[] = [
  'happy-fast-finality',
  'happy-fast-finality',
  'turn-streak-bep590',
  'noturn-wiggle',
  'justified-beats-td',
  'epoch-slash',
];

const ARCHETYPE_BLUEPRINTS: Readonly<Record<BscScenarioArchetype, BscRoundBlueprint>> = {
  'happy-fast-finality': {
    archetype: 'happy-fast-finality',
    isInTurn: true,
    inTurnSignedRecently: false,
    backupStep: 0,
    realBlockDurationMs: 450,
    blsVotes: 18,
    inclusionDepth: 1,
    consecutiveJustified: true,
    hasCompetingHigherTdFork: false,
    competingTdDelta: 0,
    isEpochBoundary: false,
    turnStreakOffset: 4,
    maliciousVoteKind: 'NONE',
    faultyProducerIndex: null,
    keeperCallout:
      'In-turn DIFF=2 sealed at 0ms backoff; 18/21 BLS votes justify T and finalize T-1 in ~900ms.',
    scenarioNote:
      'Happy path: Fermi 450ms cadence, DIFF_INTURN = 2, 14/21 BLS quorum crossed, consecutive blocks finalize.',
  },
  'noturn-wiggle': {
    archetype: 'noturn-wiggle',
    isInTurn: false,
    inTurnSignedRecently: false,
    backupStep: 0,
    realBlockDurationMs: 2450,
    blsVotes: 16,
    inclusionDepth: 1,
    consecutiveJustified: true,
    hasCompetingHigherTdFork: false,
    competingTdDelta: 0,
    isEpochBoundary: false,
    turnStreakOffset: 7,
    maliciousVoteKind: 'NONE',
    faultyProducerIndex: 0,
    keeperCallout:
      'In-turn validator stalled; backup waited 2000ms Lorentz wiggle and sealed DIFF_NOTURN = 1.',
    scenarioNote:
      'Wiggle failover: 2000ms Lorentz initial backoff + 450ms interval keeps chain live with DIFF=1.',
  },
  'turn-streak-bep590': {
    archetype: 'turn-streak-bep590',
    isInTurn: true,
    inTurnSignedRecently: false,
    backupStep: 0,
    realBlockDurationMs: 450,
    blsVotes: 17,
    inclusionDepth: 3,
    consecutiveJustified: true,
    hasCompetingHigherTdFork: false,
    competingTdDelta: 0,
    isEpochBoundary: false,
    turnStreakOffset: 12,
    maliciousVoteKind: 'NONE',
    faultyProducerIndex: null,
    keeperCallout:
      'Turn streak block 12/16 includes delayed BLS attestation at BEP-590 depth 3/3; BEP-524 prunes Recents.',
    scenarioNote:
      'BEP-590 allows ancestor attestations up to kAncestorGenerationDepth = 3 (depth 4 would be rejected).',
  },
  'justified-beats-td': {
    archetype: 'justified-beats-td',
    isInTurn: true,
    inTurnSignedRecently: false,
    backupStep: 0,
    realBlockDurationMs: 450,
    blsVotes: 15,
    inclusionDepth: 2,
    consecutiveJustified: true,
    hasCompetingHigherTdFork: true,
    competingTdDelta: 3,
    isEpochBoundary: false,
    turnStreakOffset: 9,
    maliciousVoteKind: 'NONE',
    faultyProducerIndex: null,
    keeperCallout:
      'ReorgNeededWithFastFinality picked higher justifiedNumber even though the rival fork held +3 higher TD.',
    scenarioNote:
      'Fast finality fork-choice: higher justifiedNumber strictly beats raw TotalDifficulty.',
  },
  'epoch-slash': {
    archetype: 'epoch-slash',
    isInTurn: true,
    inTurnSignedRecently: false,
    backupStep: 0,
    realBlockDurationMs: 450,
    blsVotes: 19,
    inclusionDepth: 1,
    consecutiveJustified: true,
    hasCompetingHigherTdFork: false,
    competingTdDelta: 0,
    isEpochBoundary: true,
    turnStreakOffset: 16,
    maliciousVoteKind: 'DOUBLE_VOTE',
    faultyProducerIndex: 1,
    keeperCallout:
      'Epoch 1000 rotates 21 Cabinet from 45 elected; VoteManager.UnderRules slashed FermiCab for DoubleVote.',
    scenarioNote:
      'Maxwell epoch boundary + slashing: DoubleVote (same targetNumber, two hashes) caught and jailed.',
  },
};

export function isBscScenarioId(id: string): id is BscScenarioId {
  return BSC_SCENARIOS.some((scenario) => scenario.id === id);
}

export function resolveBscRoundBlueprint(
  scenarioId: BscScenarioId,
  roundIndex: number,
): BscRoundBlueprint {
  if (scenarioId === 'live-loop') {
    const normalized =
      ((roundIndex % LIVE_LOOP_ROTATION.length) + LIVE_LOOP_ROTATION.length) %
      LIVE_LOOP_ROTATION.length;
    const archetype = LIVE_LOOP_ROTATION[normalized] ?? 'happy-fast-finality';
    return ARCHETYPE_BLUEPRINTS[archetype];
  }
  return ARCHETYPE_BLUEPRINTS[scenarioId];
}

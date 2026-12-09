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
    name: 'Live 450ms Block Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Cycles continuously through 450ms in-turn fast finality, 2-second backup handoffs, delayed vote certificates, fast-finality fork switches, and 1,000-block validator rotations.',
    watchFor:
      'Watch in-turn (+2) vs backup (+1) weight bars, the 14-of-21 vote threshold, and two-block ~900ms finality.',
  },
  {
    id: 'happy-fast-finality',
    shortLabel: 'Fast Final',
    name: 'In-Turn Fast Finality (450ms)',
    badge: 'FINALIZED',
    badgeTone: 'positive',
    summary:
      'The scheduled Cabinet validator seals right away with in-turn priority (+2 weight, 0ms wait). 18 of 21 validator votes justify the new block and lock in the previous one in ~900ms.',
    watchFor:
      'Watch the 0ms seal, the 14-of-21 vote threshold crossing, an immediate vote certificate, and two back-to-back justified blocks locking finality.',
  },
  {
    id: 'noturn-wiggle',
    shortLabel: 'Backup Wait',
    name: 'Out-of-Turn Backup Wait',
    badge: 'BACKUP (+1)',
    badgeTone: 'warning',
    summary:
      'The scheduled Cabinet validator misses its turn. A backup validator waits a 2-second safety pause and steps in with a backup block (+1 weight) to keep the chain moving.',
    watchFor:
      'Watch the real-time clock stretch to 2,450ms (2s backup wait + 450ms slot) while the backup block still gathers 14-of-21 fast-finality votes.',
  },
  {
    id: 'turn-streak-bep590',
    shortLabel: 'Late Votes',
    name: '16-Block Turn & Delayed Vote Certificate',
    badge: 'DEPTH 3/3',
    badgeTone: 'accent',
    summary:
      'One validator leads a 16-block streak while a delayed validator vote certificate arrives 3 blocks later — the maximum allowed — and the recent-signer cooldown list trims cleanly.',
    watchFor:
      'Watch the arrival-window meter hit 3 of 3 blocks (anything 4+ blocks late is rejected) alongside the 16-block turn streak progress.',
  },
  {
    id: 'justified-beats-td',
    shortLabel: 'Finality Wins',
    name: 'Fast Finality Beats Heavier Fork',
    badge: 'REORG',
    badgeTone: 'warning',
    summary:
      'A competing branch has more raw block weight, but the other branch carries a newer 14-of-21 validator vote checkpoint. Fast finality outranks raw block weight and switches immediately.',
    watchFor:
      'Watch the fork graph pick the validator-justified branch even though the rival branch has higher raw block weight.',
  },
  {
    id: 'epoch-slash',
    shortLabel: 'Epoch/Slash',
    name: '1,000-Block Rotation & Vote Slashing',
    badge: 'SLASHED',
    badgeTone: 'danger',
    summary:
      'At a 1,000-block epoch boundary (21 active Cabinet validators rotated from 45 elected), the vote watchdog catches a validator double-voting for two conflicting blocks and slashes its stake.',
    watchFor:
      'Watch the faulty validator get flagged for double-voting while the remaining honest Cabinet still hits 14 of 21 votes and finalizes the epoch block.',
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
      'In-turn block (+2 weight) sealed with zero wait; 18 of 21 validator votes justify this block and lock the prior one in ~900ms.',
    scenarioNote:
      'Happy path: 450ms cadence, in-turn priority (+2 weight), 14-of-21 majority met, back-to-back blocks finalize.',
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
      'Scheduled validator stalled; a backup waited the 2-second safety pause and sealed a backup block (+1 weight).',
    scenarioNote:
      'Backup handoff: 2,000ms backup wait + 450ms block slot keeps the chain live with +1 backup weight.',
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
      'Block 12 of a 16-block turn bundles a delayed vote certificate at 3 of 3 blocks back, and trims the recent-signer cooldown.',
    scenarioNote:
      'Delayed vote certificates are still valid up to 3 blocks later (4+ blocks late would be rejected).',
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
      'Fast finality outranked raw block weight — the chain switched to the newer justified checkpoint over a +3 heavier rival fork.',
    scenarioNote:
      'Fast-finality fork rule: a higher validator-justified block always beats raw block weight.',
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
      'Epoch 1,000 rotates 21 Cabinet validators from 45 elected; the vote watchdog caught FermiCab double-voting and slashed it.',
    scenarioNote:
      'Epoch rotation & slashing: double-voting for two conflicting blocks at the same height gets caught and jailed.',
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

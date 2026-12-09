import type { ProtocolScenario } from '../../core/protocol.ts';

export type SolanaScenarioId =
  | 'live-loop'
  | 'fast-80'
  | 'slow-60'
  | 'skip-cert'
  | 'split-fallback'
  | 'rotor-window';

export interface SolanaSlotScript {
  readonly scenarioId: SolanaScenarioId;
  readonly variantTag: string;
  readonly shredsTarget: number;
  readonly shredsWithheld: boolean;
  readonly notarPct: number;
  readonly skipPct: number;
  readonly finalVotePct: number;
  readonly fallbackNotarPct: number;
  readonly fallbackSkipPct: number;
  readonly totalNotarPct: number;
  readonly maxNotarBlockPct: number;
  readonly fallbackBlocksCount: number;
  readonly equivocatingLeader: boolean;
  readonly laggedValidatorIndex: number | null;
  readonly standstillWindows: number;
  readonly leaderLatencyMs: number;
  readonly calloutProposal: string;
  readonly calloutQuorum: string;
  readonly calloutFinal: string;
}

export const SOLANA_SCENARIOS: readonly ProtocolScenario[] = [
  {
    id: 'live-loop',
    shortLabel: 'Live',
    name: 'Live Alpenglow Loop',
    badge: 'LIVE',
    badgeTone: 'accent',
    summary:
      'Continuous 400ms Solana slots rotating across instant 1-round finality (80%), two-round finality (60%), skipped slots, and split-vote fallbacks.',
    watchFor:
      'Watch the 4-slot leader window advance as validators pick 1-round (80%) or 2-round (60%) finality.',
  },
  {
    id: 'fast-80',
    shortLabel: '80% Fast',
    name: 'Instant 1-Round Finality (80%)',
    badge: 'FAST',
    badgeTone: 'positive',
    summary:
      'The leader sends 64 data pieces, validators rebuild the block once 32 arrive, and 80%+ Round 1 votes seal instant 1-round finality in ~100–150ms.',
    watchFor:
      'Round 1 votes cross the 80% line right away, skipping Round 2 completely.',
  },
  {
    id: 'slow-60',
    shortLabel: '60% Slow',
    name: '2-Round Finality (60%)',
    badge: 'SLOW',
    badgeTone: 'accent',
    summary:
      'With ~20% of stake delayed, Round 1 reaches 74% (60%–79%), then 60%+ Round 2 final votes seal the block in ~150–200ms.',
    watchFor:
      'Round 1 lands between 60% and 80%, activating the Round 2 final vote meter.',
  },
  {
    id: 'skip-cert',
    shortLabel: 'Skip Cert',
    name: 'Leader Stall & Skip Proof',
    badge: 'SKIP',
    badgeTone: 'danger',
    summary:
      'An offline leader delivers only 18 of 64 data pieces (short of the 32 needed to rebuild the block). At the 400ms timeout, 60%+ skip votes move on.',
    watchFor:
      'The data piece meter stalls below 32 of 64, triggering skip votes and stall backoff tracking.',
  },
  {
    id: 'split-fallback',
    shortLabel: 'Fallback',
    name: 'Split Vote & Fallback Rescue',
    badge: 'FALLBACK',
    badgeTone: 'warning',
    summary:
      'A double-proposing leader splits Round 1 votes (42% Block A, 16% Block B, 24% Skip). Split-vote fallback rules (40% threshold) rescue progress.',
    watchFor:
      'Neither 60% approval nor 60% skip clears in Round 1, so fallback votes combine to approve Block A.',
  },
  {
    id: 'rotor-window',
    shortLabel: '32/64 Pieces',
    name: '32-of-64 Rebuild & 4-Slot Window',
    badge: 'WINDOW',
    badgeTone: 'positive',
    summary:
      'Shows block reconstruction unlocking the instant 32 of 64 data pieces arrive across a 4-slot consecutive leader window.',
    watchFor:
      'The block rebuilds the moment piece 32 lands, while the 4 footer cells track each slot in the leader window.',
  },
];

export const SOLANA_SCENARIO_MAP: Readonly<Record<SolanaScenarioId, ProtocolScenario>> = {
  'live-loop': SOLANA_SCENARIOS[0]!,
  'fast-80': SOLANA_SCENARIOS[1]!,
  'slow-60': SOLANA_SCENARIOS[2]!,
  'skip-cert': SOLANA_SCENARIOS[3]!,
  'split-fallback': SOLANA_SCENARIOS[4]!,
  'rotor-window': SOLANA_SCENARIOS[5]!,
};

export function isSolanaScenarioId(value: string): value is SolanaScenarioId {
  return value in SOLANA_SCENARIO_MAP;
}

const FIXED_SCRIPTS: Readonly<Record<Exclude<SolanaScenarioId, 'live-loop'>, SolanaSlotScript>> = {
  'fast-80': {
    scenarioId: 'fast-80',
    variantTag: 'FAST-80',
    shredsTarget: 56,
    shredsWithheld: false,
    notarPct: 86,
    skipPct: 4,
    finalVotePct: 0,
    fallbackNotarPct: 0,
    fallbackSkipPct: 0,
    totalNotarPct: 86,
    maxNotarBlockPct: 86,
    fallbackBlocksCount: 0,
    equivocatingLeader: false,
    laggedValidatorIndex: null,
    standstillWindows: 0,
    leaderLatencyMs: 128,
    calloutProposal: '64 data pieces out! Waiting for 32 to rebuild the block.',
    calloutQuorum: '86% Round 1 votes! Over 80% clears instant 1-round finality!',
    calloutFinal: 'Instant 1-round finality sealed in 128ms!',
  },
  'slow-60': {
    scenarioId: 'slow-60',
    variantTag: 'SLOW-60',
    shredsTarget: 44,
    shredsWithheld: false,
    notarPct: 74,
    skipPct: 8,
    finalVotePct: 72,
    fallbackNotarPct: 0,
    fallbackSkipPct: 0,
    totalNotarPct: 74,
    maxNotarBlockPct: 74,
    fallbackBlocksCount: 0,
    equivocatingLeader: false,
    laggedValidatorIndex: 3,
    standstillWindows: 0,
    leaderLatencyMs: 184,
    calloutProposal: 'One relay lags (~20% stake), but 44 of 64 pieces still rebuild the block!',
    calloutQuorum: '74% Round 1 votes (under 80%). Moving to Round 2 final votes!',
    calloutFinal: '72% Round 2 final votes sealed the slot in 184ms!',
  },
  'skip-cert': {
    scenarioId: 'skip-cert',
    variantTag: 'SKIP-CERT',
    shredsTarget: 18,
    shredsWithheld: true,
    notarPct: 12,
    skipPct: 68,
    finalVotePct: 0,
    fallbackNotarPct: 0,
    fallbackSkipPct: 0,
    totalNotarPct: 12,
    maxNotarBlockPct: 12,
    fallbackBlocksCount: 0,
    equivocatingLeader: false,
    laggedValidatorIndex: null,
    standstillWindows: 2,
    leaderLatencyMs: 400,
    calloutProposal: 'Leader stalled at 18 of 64 pieces. Below the 32 needed to rebuild!',
    calloutQuorum: '400ms timeout hit! 68% voted to skip this slot.',
    calloutFinal: 'Skip proof stamped! Moving cleanly to the next slot.',
  },
  'split-fallback': {
    scenarioId: 'split-fallback',
    variantTag: 'SPLIT-FB',
    shredsTarget: 40,
    shredsWithheld: false,
    notarPct: 42,
    skipPct: 24,
    finalVotePct: 0,
    fallbackNotarPct: 24,
    fallbackSkipPct: 18,
    totalNotarPct: 58,
    maxNotarBlockPct: 42,
    fallbackBlocksCount: 2,
    equivocatingLeader: true,
    laggedValidatorIndex: null,
    standstillWindows: 1,
    leaderLatencyMs: 292,
    calloutProposal: 'Split! Leader sent two competing versions: Block A and Block B.',
    calloutQuorum: 'Split-vote fallback active (42% on Block A, 40% safety floor met)!',
    calloutFinal: 'Fallback approval (66%) rescues the split slot!',
  },
  'rotor-window': {
    scenarioId: 'rotor-window',
    variantTag: 'ROTOR-32',
    shredsTarget: 48,
    shredsWithheld: false,
    notarPct: 84,
    skipPct: 4,
    finalVotePct: 0,
    fallbackNotarPct: 0,
    fallbackSkipPct: 0,
    totalNotarPct: 84,
    maxNotarBlockPct: 84,
    fallbackBlocksCount: 0,
    equivocatingLeader: false,
    laggedValidatorIndex: null,
    standstillWindows: 0,
    leaderLatencyMs: 136,
    calloutProposal: '4-slot leader window streaming 64 data pieces per block slice!',
    calloutQuorum: 'Piece 32 landed! Block rebuilt and 84% cast Round 1 votes.',
    calloutFinal: 'Instant 1-round finality locked! Next slot in the leader window.',
  },
};

const LIVE_LOOP_ORDER: readonly Exclude<SolanaScenarioId, 'live-loop'>[] = [
  'fast-80',
  'rotor-window',
  'slow-60',
  'fast-80',
  'skip-cert',
  'split-fallback',
];

export function resolveSlotScript(
  scenarioId: SolanaScenarioId,
  slotIndex: number,
  jitter: number,
): SolanaSlotScript {
  const effectiveId: Exclude<SolanaScenarioId, 'live-loop'> =
    scenarioId === 'live-loop'
      ? LIVE_LOOP_ORDER[Math.abs(slotIndex) % LIVE_LOOP_ORDER.length]!
      : scenarioId;
  const base = FIXED_SCRIPTS[effectiveId];

  if (scenarioId !== 'live-loop') {
    return base;
  }

  const shredJitter = Math.round((jitter - 0.5) * 6);
  const voteJitter = Math.round((jitter - 0.5) * 4);

  if (effectiveId === 'fast-80' || effectiveId === 'rotor-window') {
    return {
      ...base,
      scenarioId: 'live-loop',
      shredsTarget: Math.max(36, Math.min(64, base.shredsTarget + shredJitter)),
      notarPct: Math.max(81, Math.min(94, base.notarPct + voteJitter)),
    };
  }

  if (effectiveId === 'slow-60') {
    return {
      ...base,
      scenarioId: 'live-loop',
      shredsTarget: Math.max(34, Math.min(58, base.shredsTarget + shredJitter)),
      notarPct: Math.max(64, Math.min(77, base.notarPct + voteJitter)),
      finalVotePct: Math.max(64, Math.min(78, base.finalVotePct + voteJitter)),
    };
  }

  return {
    ...base,
    scenarioId: 'live-loop',
  };
}

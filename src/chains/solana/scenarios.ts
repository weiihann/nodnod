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
      'Continuous 400ms Solana slots rotating across 80% Fast Finality, 60% Slow Finality, Skip certificates, and Split Fallbacks.',
    watchFor:
      'Watch the 4-slot leader window advance as Votor picks Fast (80%) or Slow (60%) BLS certificates.',
  },
  {
    id: 'fast-80',
    shortLabel: '80% Fast',
    name: '1-Round Fast Finality (80%)',
    badge: 'FAST',
    badgeTone: 'positive',
    summary:
      'Leader streams 64 RS shreds, validators decode at 32/64, and >=80% Round 1 NotarizationVote stamps FinalizeFast in ~100-150ms.',
    watchFor:
      'Round 1 crosses the 80% FAST line immediately, skipping Round 2 altogether.',
  },
  {
    id: 'slow-60',
    shortLabel: '60% Slow',
    name: '2-Round Slow Finality (60%)',
    badge: 'SLOW',
    badgeTone: 'accent',
    summary:
      'With ~20% stake delayed, Round 1 reaches 74% (>=60%, <80%) to Notarize, then Round 2 FinalizationVote >=60% seals Finalize in ~150-200ms.',
    watchFor:
      'Round 1 halts between 60% and 80%, activating the Round 2 FinalizationVote meter.',
  },
  {
    id: 'skip-cert',
    shortLabel: 'Skip Cert',
    name: 'Leader Stall & Skip Certificate',
    badge: 'SKIP',
    badgeTone: 'danger',
    summary:
      'Offline leader delivers only 18/64 shreds (below the 32-shred RS threshold). At DELTA_TIMEOUT (400ms), >=60% SkipVotes mint a Skip cert.',
    watchFor:
      'The shred meter stalls under 32/64, triggering SkipVotes and standstill backoff tracking.',
  },
  {
    id: 'split-fallback',
    shortLabel: 'Fallback',
    name: 'Split Vote & SafeToNotar Fallback',
    badge: 'FALLBACK',
    badgeTone: 'warning',
    summary:
      'Equivocating leader splits Round 1 votes (42% Block A, 16% Block B, 24% Skip). Agave SafeToNotar (>=40%) and SafeToSkip (>=40%) rescue progress.',
    watchFor:
      'Neither 60% Notarize nor 60% Skip clears in Round 1, so fallback votes combine to mint NotarizeFallback.',
  },
  {
    id: 'rotor-window',
    shortLabel: '32/64 RS',
    name: 'Rotor 32-of-64 & 4-Slot Window',
    badge: 'WINDOW',
    badgeTone: 'positive',
    summary:
      'Highlights Reed-Solomon slice decoding right at 32 of 64 shreds across a 4-slot consecutive leader window (NUM_CONSECUTIVE_LEADER_SLOTS = 4).',
    watchFor:
      'Slice reconstruction unlocks the instant shred 32 lands, while the 4 footer cells track each slot in the leader window.',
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
    calloutProposal: '64 RS shreds out! Sniffing for 32/64 decode!',
    calloutQuorum: '86% NotarizationVote! 80% FAST path cleared!',
    calloutFinal: 'FinalizeFast BLS cert sealed in 128ms!',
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
    calloutProposal: 'One relay lags (~20% stake), 44/64 shreds still decode!',
    calloutQuorum: '74% Notarize cert (<80% Fast) -> Round 2 FinalizationVote!',
    calloutFinal: '72% Round 2 Finalize cert sealed in 184ms!',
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
    calloutProposal: 'Leader stalled at 18/64 shreds — below 32 RS floor!',
    calloutQuorum: 'DELTA_TIMEOUT 400ms hit: 68% SkipVote quorum!',
    calloutFinal: 'Skip BLS cert stamped! Moving to next slot!',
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
    calloutProposal: 'Split! Leader equivocated into Block A and Block B!',
    calloutQuorum: 'SafeToNotar (42%>=40%) & SafeToSkip (40%>=40%) active!',
    calloutFinal: 'NotarizeFallback cert (66%) rescues the split slot!',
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
    calloutProposal: '4-slot leader window streaming 64 RS shreds per slice!',
    calloutQuorum: 'Shred 32 landed! Slice decoded -> 84% NotarizationVote!',
    calloutFinal: 'FinalizeFast cert locked! Next slot in leader window!',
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

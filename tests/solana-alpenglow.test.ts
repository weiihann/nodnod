import { describe, expect, it } from 'vitest';
import {
  AGAVE_COMMIT,
  BYZANTINE_TOLERANCE_PCT,
  CRASH_TOLERANCE_PCT,
  DATA_SHREDS_THRESHOLD,
  DELTA_MS,
  DELTA_STANDSTILL_MS,
  DELTA_TIMEOUT_MS,
  FAST_FINALIZE_THRESHOLD_PCT,
  MAX_ACTIVE_VALIDATORS,
  MAX_FALLBACK_BLOCKS,
  NUM_CONSECUTIVE_LEADER_SLOTS,
  OFFLINE_TOLERANCE_PCT,
  REAL_CADENCE_TAG,
  REWARD_SETTLEMENT_SLOT_DELAY,
  SHREDS_PER_SLICE,
  SIMD_COMMIT,
  SKIP_THRESHOLD_PCT,
  SLOT_DURATION_MS,
  SLOW_FINALIZE_THRESHOLD_PCT,
  SLOW_NOTARIZE_THRESHOLD_PCT,
  SOLANA_ACCENT,
  SOLANA_CHAIN_ID,
  SOLANA_MASCOT_SPECIES,
  SOLANA_REFS,
  SOLANA_SCENARIOS,
  SOLANA_SPEC,
  SOLANA_VALIDATORS,
  STANDSTILL_MAX_TIMEOUT_MS,
  SolanaSimulation,
  VALIDATOR_ADMISSION_TICKET_SOL,
  VISUAL_SLOT_DURATION_MS,
  canReconstructSlice,
  computeStandstillTimeoutMs,
  createSolanaEngine,
  evaluateVotorRound1,
  evaluateVotorRound2,
  isSafeToNotar,
  isSafeToSkip,
  resolveVotorOutcome,
  type SolanaScenarioId,
} from '../src/chains/solana/index.ts';

describe('Solana Alpenglow constants and authoritative metadata', () => {
  it('pins Agave and SIMD-0326 constants, accent, mascot, and validator set', () => {
    expect(SOLANA_CHAIN_ID).toBe('solana-alpenglow');
    expect(SOLANA_MASCOT_SPECIES).toBe('shiba');
    expect(SOLANA_ACCENT).toEqual({
      primaryLight: '#177E68',
      primaryDark: '#74DFC4',
      softLight: '#DCF6EF',
      softDark: '#1C3F3A',
    });

    expect(BYZANTINE_TOLERANCE_PCT).toBe(20);
    expect(OFFLINE_TOLERANCE_PCT).toBe(20);
    expect(CRASH_TOLERANCE_PCT).toBe(40);
    expect(MAX_ACTIVE_VALIDATORS).toBe(2_000);
    expect(VALIDATOR_ADMISSION_TICKET_SOL).toBe(0.8);
    expect(REWARD_SETTLEMENT_SLOT_DELAY).toBe(8);

    expect(SLOT_DURATION_MS).toBe(400);
    expect(NUM_CONSECUTIVE_LEADER_SLOTS).toBe(4);
    expect(DELTA_MS).toBe(250);
    expect(DELTA_TIMEOUT_MS).toBe(400);
    expect(DELTA_STANDSTILL_MS).toBe(10_000);
    expect(STANDSTILL_MAX_TIMEOUT_MS).toBe(3_600_000);
    expect(VISUAL_SLOT_DURATION_MS).toBe(8_000);
    expect(REAL_CADENCE_TAG).toBe('400ms slot · slow-mo');

    expect(SHREDS_PER_SLICE).toBe(64);
    expect(DATA_SHREDS_THRESHOLD).toBe(32);
    expect(FAST_FINALIZE_THRESHOLD_PCT).toBe(80);
    expect(SLOW_NOTARIZE_THRESHOLD_PCT).toBe(60);
    expect(SLOW_FINALIZE_THRESHOLD_PCT).toBe(60);
    expect(SKIP_THRESHOLD_PCT).toBe(60);
    expect(MAX_FALLBACK_BLOCKS).toBe(4);

    expect(SOLANA_VALIDATORS).toHaveLength(4);
    const totalStake = SOLANA_VALIDATORS.reduce(
      (sum, item) => sum + item.stakePct,
      0,
    );
    expect(totalStake).toBe(100);

    expect(SOLANA_REFS.certificateThresholds.commit).toBe(AGAVE_COMMIT);
    expect(SOLANA_REFS.fallbackSafety.commit).toBe(AGAVE_COMMIT);
    expect(SOLANA_REFS.simd0326Votor.commit).toBe(SIMD_COMMIT);

    const specText = [
      ...SOLANA_SPEC.features.map((item) => item.summary),
      ...SOLANA_SPEC.notes.map((item) => item.summary),
    ].join(' ');
    expect(specText).toContain('Turbine');
    expect(specText).toContain('Rotor');
    expect(specText).toContain('SIMD-0326');
  });
});

describe('Votor dual-path thresholds and fallback safety rules', () => {
  it('enforces exact 79% vs 80% Fast Finalize and 59% vs 60% Notarize/Skip boundaries in Round 1', () => {
    expect(evaluateVotorRound1(79, 5)).toBe('NOTARIZED');
    expect(evaluateVotorRound1(80, 5)).toBe('FAST_FINALIZED');
    expect(evaluateVotorRound1(92, 0)).toBe('FAST_FINALIZED');

    expect(evaluateVotorRound1(59, 20)).toBe('SPLIT');
    expect(evaluateVotorRound1(60, 20)).toBe('NOTARIZED');

    expect(evaluateVotorRound1(15, 59)).toBe('SPLIT');
    expect(evaluateVotorRound1(15, 60)).toBe('SKIPPED');
    expect(evaluateVotorRound1(0, 75)).toBe('SKIPPED');
  });

  it('enforces exact 59% vs 60% FinalizationVote threshold in Round 2 and requires Round 1 notarization', () => {
    expect(evaluateVotorRound2(true, 59)).toBe('PENDING');
    expect(evaluateVotorRound2(true, 60)).toBe('FINALIZED_SLOW');
    expect(evaluateVotorRound2(true, 78)).toBe('FINALIZED_SLOW');

    expect(evaluateVotorRound2(false, 60)).toBe('PENDING');
    expect(evaluateVotorRound2(false, 95)).toBe('PENDING');
  });

  it('implements both Agave isSafeToNotar branches accurately', () => {
    expect(isSafeToNotar(39, 0)).toBe(false);
    expect(isSafeToNotar(40, 0)).toBe(true);
    expect(isSafeToNotar(45, 5)).toBe(true);

    expect(isSafeToNotar(20, 39)).toBe(false);
    expect(isSafeToNotar(20, 40)).toBe(true);
    expect(isSafeToNotar(25, 35)).toBe(true);

    expect(isSafeToNotar(19, 41)).toBe(false);
    expect(isSafeToNotar(19, 60)).toBe(false);
  });

  it('implements Agave isSafeToSkip threshold at >= 40%', () => {
    expect(isSafeToSkip(24, 58, 42)).toBe(true);
    expect(isSafeToSkip(23, 58, 42)).toBe(false);

    expect(isSafeToSkip(40, 0, 0)).toBe(true);
    expect(isSafeToSkip(39, 0, 0)).toBe(false);

    expect(isSafeToSkip(0, 80, 40)).toBe(true);
    expect(isSafeToSkip(0, 79, 40)).toBe(false);
  });

  it('enforces 31 vs 32 Reed-Solomon shred reconstruction threshold out of 64', () => {
    expect(canReconstructSlice(-5)).toBe(false);
    expect(canReconstructSlice(0)).toBe(false);
    expect(canReconstructSlice(31)).toBe(false);
    expect(canReconstructSlice(32)).toBe(true);
    expect(canReconstructSlice(64)).toBe(true);
    expect(canReconstructSlice(80)).toBe(true);
  });

  it('computes 1.05^n standstill timeout backoff with 3600s cap', () => {
    expect(computeStandstillTimeoutMs(10_000, 0)).toBe(10_000);
    expect(computeStandstillTimeoutMs(10_000, 1)).toBe(10_500);
    expect(computeStandstillTimeoutMs(10_000, 2)).toBe(11_025);
    expect(computeStandstillTimeoutMs(10_000, 10)).toBe(
      Math.round(10_000 * Math.pow(1.05, 10)),
    );
    expect(computeStandstillTimeoutMs(10_000, 200)).toBe(3_600_000);
    expect(computeStandstillTimeoutMs(10_000, 1_000)).toBe(3_600_000);
  });

  it('resolves complete Votor outcomes including NotarizeFallback max 4 block limit', () => {
    const fast = resolveVotorOutcome({
      shredsReceived: 50,
      notarPct: 80,
      skipPct: 4,
      finalVotePct: 0,
      fallbackNotarPct: 0,
      fallbackSkipPct: 0,
      totalNotarPct: 80,
      maxNotarBlockPct: 80,
      fallbackBlocksCount: 0,
    });
    expect(fast.certificate).toBe('FinalizeFast');
    expect(fast.finalized).toBe(true);

    const slow = resolveVotorOutcome({
      shredsReceived: 40,
      notarPct: 72,
      skipPct: 6,
      finalVotePct: 60,
      fallbackNotarPct: 0,
      fallbackSkipPct: 0,
      totalNotarPct: 72,
      maxNotarBlockPct: 72,
      fallbackBlocksCount: 0,
    });
    expect(slow.certificate).toBe('Finalize');
    expect(slow.finalized).toBe(true);

    const fallbackAllowed = resolveVotorOutcome({
      shredsReceived: 36,
      notarPct: 42,
      skipPct: 24,
      finalVotePct: 0,
      fallbackNotarPct: 20,
      fallbackSkipPct: 10,
      totalNotarPct: 58,
      maxNotarBlockPct: 42,
      fallbackBlocksCount: 4,
    });
    expect(fallbackAllowed.certificate).toBe('NotarizeFallback');
    expect(fallbackAllowed.notarFallbackReached).toBe(true);

    const fallbackOverCap = resolveVotorOutcome({
      shredsReceived: 36,
      notarPct: 42,
      skipPct: 24,
      finalVotePct: 0,
      fallbackNotarPct: 20,
      fallbackSkipPct: 10,
      totalNotarPct: 58,
      maxNotarBlockPct: 42,
      fallbackBlocksCount: 5,
    });
    expect(fallbackOverCap.notarFallbackReached).toBe(false);
    expect(fallbackOverCap.certificate).toBe('None');
  });
});

describe('SolanaSimulation engine across all 6 scenarios', () => {
  const allScenarioIds: readonly SolanaScenarioId[] = [
    'live-loop',
    'fast-80',
    'slow-60',
    'skip-cert',
    'split-fallback',
    'rotor-window',
  ];

  it('exposes all 6 interactive scenarios and produces complete ProtocolFrames', () => {
    expect(SOLANA_SCENARIOS.map((item) => item.id)).toEqual(allScenarioIds);

    for (const scenarioId of allScenarioIds) {
      const engine = createSolanaEngine(scenarioId, 1337);
      expect(engine).toBeInstanceOf(SolanaSimulation);
      expect(engine.chainId).toBe('solana-alpenglow');

      const startFrame = engine.getFrame();
      expect(startFrame.chainId).toBe('solana-alpenglow');
      expect(startFrame.mascotSpecies).toBe('shiba');
      expect(startFrame.accent).toEqual(SOLANA_ACCENT);
      expect(startFrame.realTimeDisplay).toBe('0ms / 400ms');
      expect(startFrame.realCadenceTag).toBe('400ms slot · slow-mo');
      expect(startFrame.producers).toHaveLength(4);
      expect(startFrame.tier4.footerCells).toHaveLength(4);
      expect(startFrame.tier3.graphNodes.length).toBeGreaterThanOrEqual(6);

      const collectedEvents = [];
      for (let tick = 0; tick < 8; tick += 1) {
        const result = engine.step(1_000);
        collectedEvents.push(...result.events);
      }

      expect(collectedEvents.length).toBeGreaterThanOrEqual(3);
      const uniqueEventIds = new Set(collectedEvents.map((ev) => ev.id));
      expect(uniqueEventIds.size).toBe(collectedEvents.length);

      const lateFrame = engine.seek(7_500);
      expect(lateFrame.realTimeDisplay).toBe('375ms / 400ms');
      expect(lateFrame.activePhaseIndex).toBe(4);

      for (const producer of lateFrame.producers) {
        expect(producer.inspect.title.length).toBeGreaterThan(0);
        expect(producer.inspect.references.length).toBeGreaterThan(0);
      }
      expect(lateFrame.voters.inspect.references.length).toBeGreaterThan(0);
      expect(lateFrame.tier1.inspect.references.length).toBeGreaterThan(0);
      expect(lateFrame.tier2.inspect.references.length).toBeGreaterThan(0);
      expect(lateFrame.tier3.inspect.references.length).toBeGreaterThan(0);
      for (const node of lateFrame.tier3.graphNodes) {
        expect(node.inspect.title.length).toBeGreaterThan(0);
        expect(node.inspect.references.length).toBeGreaterThan(0);
      }
      for (const block of lateFrame.tier4.ribbon) {
        expect(block.inspect.references.length).toBeGreaterThan(0);
      }
      for (const cell of lateFrame.tier4.footerCells) {
        expect(cell.inspect.references.length).toBeGreaterThan(0);
      }
    }
  });

  it('produces the exact expected certificate and visual signs for each fixed scenario', () => {
    const fast = createSolanaEngine('fast-80', 99).seek(7_500);
    expect(fast.tier2.parcelState).toBe('delivered');
    expect(fast.tier3.sealLabel).toBe('FAST');
    expect(fast.tier3.inspectorSign).toBe('full');
    expect(fast.tier3.graphBadge.text).toBe('FinalizeFast');

    const slow = createSolanaEngine('slow-60', 99).seek(7_500);
    expect(slow.tier2.parcelState).toBe('delivered');
    expect(slow.tier3.sealLabel).toBe('SLOW');
    expect(slow.tier3.inspectorSign).toBe('full');
    expect(slow.tier3.graphBadge.text).toBe('Finalize');

    const skip = createSolanaEngine('skip-cert', 99).seek(7_500);
    expect(skip.tier2.parcelState).toBe('withheld');
    expect(skip.tier3.sealLabel).toBe('SKIP');
    expect(skip.tier3.inspectorSign).toBe('empty');
    expect(skip.tier3.graphBadge.text).toBe('Skip');

    const split = createSolanaEngine('split-fallback', 99).seek(7_500);
    expect(split.tier3.sealLabel).toBe('FB');
    expect(split.tier3.graphBadge.text).toBe('NotarizeFallback');
    expect(split.tier3.meters).toHaveLength(3);
    expect(
      split.tier3.graphNodes.some((node) => node.id === 'sol-g-prop-a'),
    ).toBe(true);
    expect(
      split.tier3.graphNodes.some((node) => node.id === 'sol-g-prop-b'),
    ).toBe(true);

    const rotorEarly = createSolanaEngine('rotor-window', 99).seek(1_000);
    expect(rotorEarly.tier2.topBadge?.text).toBe('STREAMING');
    const rotorLate = createSolanaEngine('rotor-window', 99).seek(7_500);
    expect(rotorLate.tier2.topBadge?.text).toContain('DECODED');
    expect(rotorLate.tier3.sealLabel).toBe('FAST');
  });

  it('rotates leaders every 4 consecutive slots and stays deterministic for identical seeds', () => {
    const engineA = createSolanaEngine('live-loop', 2026);
    const engineB = createSolanaEngine('live-loop', 2026);

    const initialLeader = engineA.getFrame().producers.findIndex((p) => p.isLeader);
    expect(initialLeader).toBe(0);

    for (let i = 0; i < 4; i += 1) {
      const frameA = engineA.advanceRound().frame;
      const frameB = engineB.advanceRound().frame;
      expect(frameA.roundLabel).toBe(frameB.roundLabel);
      expect(frameA.tier3.graphBadge.text).toBe(frameB.tier3.graphBadge.text);
      expect(frameA.tier4.ribbon.map((r) => r.badge)).toEqual(
        frameB.tier4.ribbon.map((r) => r.badge),
      );
    }

    const rotatedLeader = engineA.getFrame().producers.findIndex((p) => p.isLeader);
    expect(rotatedLeader).toBe(1);

    const fallbackFrame = engineA.setScenario('unknown-scenario-id');
    expect(fallbackFrame.scenarioId).toBe('live-loop');
  });

  it('wires split-fallback to winning prop-a, formats slots as s#0000, and ramps SafeToSkip from 0%', () => {
    const engine = createSolanaEngine('split-fallback', 99);
    const startFrame = engine.seek(0);

    const parentNode = startFrame.tier3.graphNodes.find((n) => n.id === 'sol-g-parent');
    const propANode = startFrame.tier3.graphNodes.find((n) => n.id === 'sol-g-prop-a');
    const fbNode = startFrame.tier3.graphNodes.find((n) => n.id === 'sol-g-fb');

    expect(parentNode?.label).toBe('s#9999');
    expect(propANode?.label).toBe('s#0000·A');
    expect(fbNode?.parentId).toBe('sol-g-prop-a');

    const startSafetyMeter = startFrame.tier3.meters[2];
    expect(startSafetyMeter).toBeDefined();
    expect(startSafetyMeter!.fillPct).toBe(0);
    expect(startSafetyMeter!.valueText).toBe('0%');

    const midSafetyMeter = engine.seek(4_275).tier3.meters[2];
    expect(midSafetyMeter!.fillPct).toBeGreaterThan(0);
    expect(midSafetyMeter!.fillPct).toBeLessThan(40);

    const lateSafetyMeter = engine.seek(7_500).tier3.meters[2];
    expect(lateSafetyMeter!.fillPct).toBe(40);
    expect(lateSafetyMeter!.valueText).toBe('40%');
  });
});

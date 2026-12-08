import { describe, expect, it } from 'vitest';
import {
  BSC_ACCENT,
  BSC_CHAIN_ID,
  BSC_MAINNET_CHAIN_ID,
  BSC_MASCOT_SPECIES,
  BSC_MINER_HISTORY_CHECK_LEN,
  BSC_REFS,
  BSC_SCENARIOS,
  CABINET_VALIDATORS,
  CABINET_VALIDATOR_COUNT,
  DIFF_INTURN,
  DIFF_NOTURN,
  ELECTED_VALIDATOR_COUNT,
  FERMI_BLOCK_INTERVAL_MS,
  FERMI_TURN_LENGTH,
  K_ANCESTOR_GENERATION_DEPTH,
  LORENTZ_INITIAL_BACKOFF_MS,
  MAXWELL_EPOCH_LENGTH,
  VISUAL_CYCLE_MS,
  WIGGLE_TIME_MS,
  blockDifficulty,
  computeBackoffMs,
  createBscEngine,
  detectDoubleSign,
  detectMaliciousVote,
  evaluateFastFinality,
  fastFinalityQuorum,
  inTurnValidatorIndex,
  minerHistoryCheckLen,
  reorgNeededWithFastFinality,
  type BscScenarioId,
} from '../src/chains/bsc/index.ts';

describe('BSC Parlia constants and authoritative grounding', () => {
  it('encodes exact Fermi, Maxwell, Lorentz, and BEP-590 mainnet parameters', () => {
    expect(BSC_CHAIN_ID).toBe('bsc-parlia');
    expect(BSC_MAINNET_CHAIN_ID).toBe(56);
    expect(BSC_MASCOT_SPECIES).toBe('bunny');
    expect(BSC_ACCENT).toEqual({
      primaryLight: '#946C07',
      primaryDark: '#F5D678',
      softLight: '#FCF4D6',
      softDark: '#423819',
    });
    expect(FERMI_BLOCK_INTERVAL_MS).toBe(450);
    expect(MAXWELL_EPOCH_LENGTH).toBe(1000);
    expect(FERMI_TURN_LENGTH).toBe(16);
    expect(CABINET_VALIDATOR_COUNT).toBe(21);
    expect(ELECTED_VALIDATOR_COUNT).toBe(45);
    expect(K_ANCESTOR_GENERATION_DEPTH).toBe(3);
    expect(DIFF_INTURN).toBe(2);
    expect(DIFF_NOTURN).toBe(1);
    expect(LORENTZ_INITIAL_BACKOFF_MS).toBe(2000);
    expect(WIGGLE_TIME_MS).toBe(1000);
    expect(VISUAL_CYCLE_MS).toBe(8000);
    expect(BSC_MINER_HISTORY_CHECK_LEN).toBe(175);
    expect(CABINET_VALIDATORS.map((v) => v.name)).toEqual([
      'PancakeBun',
      'FermiCab',
      'ParliaGold',
      'MaxwellHop',
    ]);
    for (const ref of Object.values(BSC_REFS)) {
      expect(ref.repo).toBe('bnb-chain/bsc');
      expect(ref.commit).toBe('64c544ee39151a0cee0130b13ec6a76d2102c711');
      expect(ref.line).toBeGreaterThan(0);
    }
  });
});

describe('BSC Parlia pure consensus rules', () => {
  it('computes BLS fast-finality quorum ceil(2 * N / 3) with 14/21 threshold', () => {
    expect(fastFinalityQuorum(21)).toBe(14);
    expect(fastFinalityQuorum(3)).toBe(2);
    expect(fastFinalityQuorum(4)).toBe(3);
    expect(fastFinalityQuorum(45)).toBe(30);
    expect(fastFinalityQuorum(0)).toBe(0);

    const belowQuorum = evaluateFastFinality(100, 101, 13, 21, 1);
    expect(belowQuorum.justified).toBe(false);
    expect(belowQuorum.finalizedNumber).toBeNull();
    expect(belowQuorum.quorumRequired).toBe(14);

    const atQuorum = evaluateFastFinality(100, 101, 14, 21, 1);
    expect(atQuorum.justified).toBe(true);
    expect(atQuorum.finalizedNumber).toBe(100);
    expect(atQuorum.quorumRequired).toBe(14);
  });

  it('computes Lorentz wiggle backoff for in-turn, out-of-turn, and recent-signer shifts', () => {
    expect(computeBackoffMs(true, false, 0)).toBe(0);
    expect(computeBackoffMs(true, true, 3)).toBe(0);

    expect(computeBackoffMs(false, false, 0)).toBe(2000);
    expect(computeBackoffMs(false, false, 1)).toBe(3000);
    expect(computeBackoffMs(false, false, 2)).toBe(4000);

    expect(computeBackoffMs(false, true, 0)).toBe(0);
    expect(computeBackoffMs(false, true, 1)).toBe(2000);
    expect(computeBackoffMs(false, true, 2)).toBe(3000);
  });

  it('enforces BEP-590 kAncestorGenerationDepth <= 3 and consecutive finalization', () => {
    expect(evaluateFastFinality(500, 501, 14, 21, 1)).toEqual({
      justified: true,
      finalizedNumber: 500,
      quorumRequired: 14,
      withinDepth: true,
    });
    expect(evaluateFastFinality(500, 501, 14, 21, 3)).toEqual({
      justified: true,
      finalizedNumber: 500,
      quorumRequired: 14,
      withinDepth: true,
    });

    const depth4 = evaluateFastFinality(500, 501, 21, 21, 4);
    expect(depth4.withinDepth).toBe(false);
    expect(depth4.justified).toBe(false);
    expect(depth4.finalizedNumber).toBeNull();

    const depth0 = evaluateFastFinality(500, 501, 21, 21, 0);
    expect(depth0.withinDepth).toBe(false);
    expect(depth0.justified).toBe(false);
    expect(depth0.finalizedNumber).toBeNull();

    const nonConsecutive = evaluateFastFinality(500, 502, 18, 21, 2);
    expect(nonConsecutive.justified).toBe(true);
    expect(nonConsecutive.finalizedNumber).toBeNull();
  });

  it('resolves fork-choice via ReorgNeededWithFastFinality (justifiedNumber > TD > lower height)', () => {
    expect(
      reorgNeededWithFastFinality(
        { number: 105, justifiedNumber: 100, totalDifficulty: 5000, timestampMs: 1000 },
        { number: 102, justifiedNumber: 101, totalDifficulty: 4990, timestampMs: 2000 },
      ),
    ).toBe(true);

    expect(
      reorgNeededWithFastFinality(
        { number: 102, justifiedNumber: 101, totalDifficulty: 4990, timestampMs: 2000 },
        { number: 105, justifiedNumber: 100, totalDifficulty: 5050, timestampMs: 1000 },
      ),
    ).toBe(false);

    expect(
      reorgNeededWithFastFinality(
        { number: 102, justifiedNumber: 101, totalDifficulty: 5001 },
        { number: 102, justifiedNumber: 101, totalDifficulty: 5002 },
      ),
    ).toBe(true);

    expect(
      reorgNeededWithFastFinality(
        { number: 102, justifiedNumber: 101, totalDifficulty: 5002 },
        { number: 102, justifiedNumber: 101, totalDifficulty: 5001 },
      ),
    ).toBe(false);

    expect(
      reorgNeededWithFastFinality(
        { number: 104, justifiedNumber: 101, totalDifficulty: 5002, timestampMs: 500 },
        { number: 103, justifiedNumber: 101, totalDifficulty: 5002, timestampMs: 600 },
      ),
    ).toBe(true);

    expect(
      reorgNeededWithFastFinality(
        { number: 103, justifiedNumber: 101, totalDifficulty: 5002, timestampMs: 600 },
        { number: 103, justifiedNumber: 101, totalDifficulty: 5002, timestampMs: 450 },
      ),
    ).toBe(true);
  });

  it('detects DOUBLE_VOTE, both directions of SURROUND_VOTE, and DoubleSign headers', () => {
    expect(
      detectMaliciousVote(
        { sourceNumber: 10, sourceHash: '0xaa', targetNumber: 11, targetHash: '0xbb' },
        { sourceNumber: 10, sourceHash: '0xaa', targetNumber: 11, targetHash: '0xcc' },
      ),
    ).toBe('DOUBLE_VOTE');

    expect(
      detectMaliciousVote(
        { sourceNumber: 10, sourceHash: '0xaa', targetNumber: 11, targetHash: '0xbb' },
        { sourceNumber: 10, sourceHash: '0xaa', targetNumber: 11, targetHash: '0xbb' },
      ),
    ).toBe('NONE');

    expect(
      detectMaliciousVote(
        { sourceNumber: 10, sourceHash: '0x10', targetNumber: 20, targetHash: '0x20' },
        { sourceNumber: 12, sourceHash: '0x12', targetNumber: 18, targetHash: '0x18' },
      ),
    ).toBe('SURROUND_VOTE');

    expect(
      detectMaliciousVote(
        { sourceNumber: 12, sourceHash: '0x12', targetNumber: 18, targetHash: '0x18' },
        { sourceNumber: 10, sourceHash: '0x10', targetNumber: 20, targetHash: '0x20' },
      ),
    ).toBe('SURROUND_VOTE');

    expect(
      detectMaliciousVote(
        { sourceNumber: 10, sourceHash: '0x10', targetNumber: 11, targetHash: '0x11' },
        { sourceNumber: 11, sourceHash: '0x11', targetNumber: 12, targetHash: '0x12' },
      ),
    ).toBe('NONE');

    expect(
      detectDoubleSign(
        { number: 200, parentHash: '0xp', coinbase: '0xv1', hash: '0xh1' },
        { number: 200, parentHash: '0xp', coinbase: '0xv1', hash: '0xh2' },
      ),
    ).toBe(true);

    expect(
      detectDoubleSign(
        { number: 200, parentHash: '0xp', coinbase: '0xv1', hash: '0xh1' },
        { number: 200, parentHash: '0xp', coinbase: '0xv2', hash: '0xh2' },
      ),
    ).toBe(false);
  });

  it('calculates turn rotation, difficulty weight, and 175-block miner history check length', () => {
    expect(blockDifficulty(true)).toBe(2);
    expect(blockDifficulty(false)).toBe(1);
    expect(minerHistoryCheckLen(21, 16)).toBe(175);

    expect(inTurnValidatorIndex(0, 21, 16)).toBe(0);
    expect(inTurnValidatorIndex(14, 21, 16)).toBe(0);
    expect(inTurnValidatorIndex(15, 21, 16)).toBe(1);
    expect(inTurnValidatorIndex(31, 21, 16)).toBe(2);
    expect(inTurnValidatorIndex(21 * 16 - 1, 21, 16)).toBe(0);
  });
});

describe('BSC Parlia ProtocolEngine simulation across all 6 scenarios', () => {
  const allScenarioIds: readonly BscScenarioId[] = [
    'live-loop',
    'happy-fast-finality',
    'noturn-wiggle',
    'turn-streak-bep590',
    'justified-beats-td',
    'epoch-slash',
  ];

  it('exposes all 6 scenarios and deterministic frames with complete inspectables', () => {
    expect(BSC_SCENARIOS.map((s) => s.id)).toEqual(allScenarioIds);

    const engineA = createBscEngine('happy-fast-finality', 56);
    const engineB = createBscEngine('happy-fast-finality', 56);
    expect(engineA.getFrame(4500)).toEqual(engineB.getFrame(4500));

    const frame = engineA.getFrame(5000);
    expect(frame.chainId).toBe('bsc-parlia');
    expect(frame.mascotSpecies).toBe('bunny');
    expect(frame.accent).toEqual(BSC_ACCENT);
    expect(frame.realCadenceTag).toBe('450ms block · slow-mo');
    expect(frame.producers).toHaveLength(4);
    expect(frame.voters.count).toBe(21);
    expect(frame.tier4.footerCells).toHaveLength(4);
    expect(frame.guide.references.length).toBeGreaterThan(0);
    expect(frame.spec.features.length).toBeGreaterThanOrEqual(5);

    for (const producer of frame.producers) {
      expect(producer.inspect.references.length).toBeGreaterThan(0);
    }
    for (const node of frame.tier3.graphNodes) {
      expect(node.inspect.references.length).toBeGreaterThan(0);
    }
    for (const block of frame.tier4.ribbon) {
      expect(block.inspect.references.length).toBeGreaterThan(0);
    }
    for (const cell of frame.tier4.footerCells) {
      expect(cell.inspect.references.length).toBeGreaterThan(0);
    }
  });

  it('steps cleanly across all 4 phases and rolls over blocks for every scenario', () => {
    for (const scenarioId of allScenarioIds) {
      const engine = createBscEngine(scenarioId, 56);
      const initial = engine.getFrame();
      expect(initial.scenarioId).toBe(scenarioId);
      expect(initial.activePhaseIndex).toBe(0);

      const seenPhases = new Set<number>([initial.activePhaseIndex]);
      const collectedEventKinds = new Set<string>();

      for (let i = 0; i < 8; i += 1) {
        const res = engine.step(1000);
        seenPhases.add(res.frame.activePhaseIndex);
        for (const ev of res.events) {
          collectedEventKinds.add(ev.kind);
        }
      }

      expect(seenPhases.has(0)).toBe(true);
      expect(seenPhases.has(1)).toBe(true);
      expect(seenPhases.has(2)).toBe(true);
      expect(seenPhases.has(3)).toBe(true);
      expect(collectedEventKinds.has('FINALIZED')).toBe(true);

      const afterRollover = engine.getFrame();
      expect(afterRollover.roundLabel).not.toBe(initial.roundLabel);
    }
  });

  it('renders scenario-specific protocol telemetry for wiggle, BEP-590 depth 3, justified > TD, and epoch slash', () => {
    const engine = createBscEngine('happy-fast-finality', 56);
    const happyEnd = engine.seek(7500);
    expect(happyEnd.tier1.sealLabel).toBe('DIFF=2');
    expect(happyEnd.realTimeDisplay).toContain('/ 450ms');
    expect(happyEnd.tier3.sealLabel).toBe('FINAL');

    engine.setScenario('noturn-wiggle');
    const wiggleStart = engine.step(500);
    expect(wiggleStart.events.some((e) => e.kind === 'TIMEOUT')).toBe(true);
    const wiggleEnd = engine.seek(7500);
    expect(wiggleEnd.tier1.sealLabel).toBe('DIFF=1');
    expect(wiggleEnd.realTimeDisplay).toContain('/ 2450ms');
    expect(wiggleEnd.realCadenceTag).toBe('2450ms wiggle · slow-mo');

    engine.setScenario('turn-streak-bep590');
    const streakMid = engine.seek(5000);
    expect(streakMid.tier2.bottomBadge?.text).toBe('DEPTH 3/3');
    expect(streakMid.epochLabel).toContain('Turn 12/16');

    engine.setScenario('justified-beats-td');
    const reorgFrame = engine.seek(5500);
    expect(reorgFrame.tier3.sealLabel).toBe('REORG');
    const orphanedRival = reorgFrame.tier3.graphNodes.find((n) => n.isOrphaned);
    const headNode = reorgFrame.tier3.graphNodes.find((n) => n.isHead);
    expect(orphanedRival).toBeDefined();
    expect(orphanedRival?.label).toContain('RIVAL');
    expect(headNode?.isOrphaned).toBe(false);

    engine.setScenario('epoch-slash');
    const slashStep = engine.step(5000);
    expect(slashStep.events.some((e) => e.kind === 'FAULT' && e.callout.includes('DOUBLE_VOTE'))).toBe(true);
    const slashFrame = slashStep.frame;
    expect(slashFrame.tier3.sealLabel).toBe('SLASH');
    expect(slashFrame.producers.some((p) => p.name === 'FermiCab' && p.isFaulty)).toBe(true);
    expect(slashFrame.tier4.footerCells[1]?.badge).toBe('ROT');

    engine.setScenario('live-loop');
    const liveSeals = new Set<string>();
    for (let r = 0; r < 6; r += 1) {
      const f = engine.seek(5500);
      liveSeals.add(`${f.tier1.sealLabel}:${f.tier3.sealLabel}`);
      engine.advanceRound();
    }
    expect(liveSeals.size).toBeGreaterThanOrEqual(4);
  });

  it('keeps producer, voter, and tier inspectable IDs stable across block rollovers', () => {
    const engine = createBscEngine('live-loop', 56);
    const frameA = engine.getFrame();
    engine.advanceRound();
    const frameB = engine.getFrame();

    expect(frameA.producers.map((p) => p.inspect.id)).toEqual([
      'bsc-validator-bsc-val-pancakebun',
      'bsc-validator-bsc-val-fermicab',
      'bsc-validator-bsc-val-parliagold',
      'bsc-validator-bsc-val-maxwellhop',
    ]);
    expect(frameB.producers.map((p) => p.inspect.id)).toEqual(
      frameA.producers.map((p) => p.inspect.id),
    );
    expect(frameA.voters.inspect.id).toBe('bsc-voters');
    expect(frameB.voters.inspect.id).toBe('bsc-voters');
    expect(frameA.tier1.inspect.id).toBe('bsc-tier1');
    expect(frameB.tier1.inspect.id).toBe('bsc-tier1');
    expect(frameA.tier2.inspect.id).toBe('bsc-tier2');
    expect(frameB.tier2.inspect.id).toBe('bsc-tier2');
    expect(frameA.tier3.inspect.id).toBe('bsc-tier3');
    expect(frameB.tier3.inspect.id).toBe('bsc-tier3');
  });

  it('increments blockNumber strictly by +1 across 15 rounds in epoch-slash and live-loop', () => {
    const parseBlockNumber = (roundLabel: string): number => {
      const match = roundLabel.match(/#([\d,]+)/);
      expect(match).not.toBeNull();
      return Number(match![1]!.replaceAll(',', ''));
    };

    for (const scenarioId of ['epoch-slash', 'live-loop'] as const) {
      const engine = createBscEngine(scenarioId, 56);
      let prev = parseBlockNumber(engine.getFrame().roundLabel);
      if (scenarioId === 'epoch-slash') {
        expect(prev).toBe(49_000_000);
      }

      for (let i = 0; i < 15; i += 1) {
        engine.advanceRound();
        const next = parseBlockNumber(engine.getFrame().roundLabel);
        expect(next).toBe(prev + 1);
        prev = next;
      }
    }
  });

  it('aligns realTimeDisplay piecewise-linearly within active phase bounds during wiggle', () => {
    const engine = createBscEngine('noturn-wiggle', 56);
    const phase1Boundary = engine.seek(1800);
    expect(phase1Boundary.activePhaseIndex).toBe(1);
    expect(phase1Boundary.realTimeDisplay).toBe('2000ms / 2450ms');
    expect(phase1Boundary.realCadenceTag).toBe('2450ms wiggle · slow-mo');

    const phase2Boundary = engine.seek(4200);
    expect(phase2Boundary.activePhaseIndex).toBe(2);
    expect(phase2Boundary.realTimeDisplay).toBe('2180ms / 2450ms');

    const phase3Boundary = engine.seek(6400);
    expect(phase3Boundary.activePhaseIndex).toBe(3);
    expect(phase3Boundary.realTimeDisplay).toBe('2340ms / 2450ms');
  });
});

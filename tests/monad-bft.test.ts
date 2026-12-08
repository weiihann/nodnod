import { describe, expect, it } from 'vitest';
import {
  DELTA_MS,
  EPOCH_LENGTH,
  EPOCH_START_DELAY,
  EXECUTION_DELAY,
  LOCAL_PROCESSING_MS,
  MAX_VALIDATOR_SET_SIZE,
  MONAD_ACCENT,
  MONAD_COMMIT,
  MONAD_MAINNET_CHAIN_ID,
  MONAD_REFS,
  MONAD_REPO,
  MONAD_SCENARIOS,
  MonadSimulation,
  PROPOSAL_BYTE_LIMIT,
  PROPOSAL_GAS_LIMIT,
  PROPOSAL_TX_LIMIT,
  RAPTORCAST_REDUNDANCY,
  ROUND_TIMEOUT_MS,
  VISUAL_DURATION_MS,
  VOTE_PACE_MS,
  compareHighExtend,
  computeRoundTimeoutMs,
  createMonadEngine,
  getCommittableRound,
  getExecutedSeqNum,
  hasHonestVote,
  hasSuperMajorityVotes,
  honestVoteThreshold,
  pickHighestExtend,
  resolveRecoveryAction,
  shouldSkipVotePace,
  superMajorityThreshold,
  type MonadScenarioId,
} from '../src/chains/monad/index.ts';
import type { ProtocolEvent } from '../src/core/protocol.ts';

describe('MonadBFT authoritative constants', () => {
  it('matches category-labs/monad-bft V_0_12_0 mainnet parameters', () => {
    expect(MONAD_MAINNET_CHAIN_ID).toBe(143);
    expect(EPOCH_LENGTH).toBe(50_000);
    expect(EPOCH_START_DELAY).toBe(5_000);
    expect(MAX_VALIDATOR_SET_SIZE).toBe(300);
    expect(VOTE_PACE_MS).toBe(300);
    expect(DELTA_MS).toBe(100);
    expect(LOCAL_PROCESSING_MS).toBe(100);
    expect(ROUND_TIMEOUT_MS).toBe(700);
    expect(PROPOSAL_TX_LIMIT).toBe(3_750);
    expect(PROPOSAL_GAS_LIMIT).toBe(150_000_000);
    expect(PROPOSAL_BYTE_LIMIT).toBe(1_500_000);
    expect(RAPTORCAST_REDUNDANCY).toBe(2.5);
    expect(EXECUTION_DELAY).toBe(3);
    expect(VISUAL_DURATION_MS).toBe(8_000);
    expect(MONAD_ACCENT).toEqual({
      primaryLight: '#6F4FD1',
      primaryDark: '#C4A8FF',
      softLight: '#ECE5FE',
      softDark: '#2E264F',
    });
  });

  it('pins all client references to category-labs/monad-bft @ d0087660', () => {
    for (const ref of Object.values(MONAD_REFS)) {
      expect(ref.repo).toBe(MONAD_REPO);
      expect(ref.commit).toBe(MONAD_COMMIT);
      expect(ref.file.length).toBeGreaterThan(0);
      expect(ref.symbol.length).toBeGreaterThan(0);
    }
    expect(MONAD_REFS.committableId.line).toBe(102);
    expect(MONAD_REFS.highExtendRank.line).toBe(312);
    expect(MONAD_REFS.executionDelay.line).toBe(115);
  });
});

describe('MonadBFT pure protocol rules', () => {
  it('enforces > 2/3 supermajority boundary (66 vs 67 of 100)', () => {
    expect(superMajorityThreshold(100)).toBe(67);
    expect(hasSuperMajorityVotes(66, 100)).toBe(false);
    expect(hasSuperMajorityVotes(67, 100)).toBe(true);
    expect(hasSuperMajorityVotes(100, 100)).toBe(true);
    expect(hasSuperMajorityVotes(2, 3)).toBe(false);
    expect(hasSuperMajorityVotes(3, 3)).toBe(true);
    expect(hasSuperMajorityVotes(200, 300)).toBe(false);
    expect(hasSuperMajorityVotes(201, 300)).toBe(true);
    expect(hasSuperMajorityVotes(1, 0)).toBe(false);
  });

  it('enforces > 1/3 honest vote boundary (33 vs 34 of 100)', () => {
    expect(honestVoteThreshold(100)).toBe(34);
    expect(hasHonestVote(33, 100)).toBe(false);
    expect(hasHonestVote(34, 100)).toBe(true);
    expect(hasHonestVote(1, 3)).toBe(false);
    expect(hasHonestVote(2, 3)).toBe(true);
    expect(hasHonestVote(100, 300)).toBe(false);
    expect(hasHonestVote(101, 300)).toBe(true);
    expect(hasHonestVote(1, 0)).toBe(false);
  });

  it('computes Pacemaker round timer as 3*delta + vote_pace + local_processing = 700ms', () => {
    expect(
      computeRoundTimeoutMs(DELTA_MS, VOTE_PACE_MS, LOCAL_PROCESSING_MS),
    ).toBe(700);
    expect(computeRoundTimeoutMs(150, 400, 50)).toBe(900);
    expect(shouldSkipVotePace(10, 11)).toBe(false);
    expect(shouldSkipVotePace(9, 11)).toBe(true);
  });

  it('applies 2-chain consecutive QC commit rule', () => {
    expect(getCommittableRound(11, 10)).toBe(10);
    expect(getCommittableRound(1, 0)).toBe(0);
    expect(getCommittableRound(12, 10)).toBeNull();
    expect(getCommittableRound(10, 10)).toBeNull();
    expect(getCommittableRound(9, 10)).toBeNull();
    expect(getCommittableRound(0, -1)).toBeNull();
  });

  it('ranks HighExtend with higher round first and QC > TIP on ties', () => {
    expect(
      compareHighExtend({ kind: 'TIP', round: 12 }, { kind: 'QC', round: 11 }),
    ).toBe(1);
    expect(
      compareHighExtend({ kind: 'QC', round: 11 }, { kind: 'TIP', round: 12 }),
    ).toBe(-1);
    expect(
      compareHighExtend({ kind: 'QC', round: 12 }, { kind: 'TIP', round: 12 }),
    ).toBe(1);
    expect(
      compareHighExtend({ kind: 'TIP', round: 12 }, { kind: 'QC', round: 12 }),
    ).toBe(-1);
    expect(
      compareHighExtend({ kind: 'QC', round: 12 }, { kind: 'QC', round: 12 }),
    ).toBe(0);
    expect(
      compareHighExtend({ kind: 'TIP', round: 12 }, { kind: 'TIP', round: 12 }),
    ).toBe(0);

    expect(
      pickHighestExtend([
        { kind: 'QC', round: 9 },
        { kind: 'TIP', round: 10 },
        { kind: 'QC', round: 10 },
        { kind: 'TIP', round: 9 },
      ]),
    ).toEqual({ kind: 'QC', round: 10 });
    expect(pickHighestExtend([])).toBeNull();
  });

  it('resolves tail-fork recovery actions for coherent Tip vs NEC vs QC', () => {
    expect(resolveRecoveryAction('TIP', true, false)).toBe('REPROPOSE_TIP');
    expect(resolveRecoveryAction('TIP', true, true)).toBe('REPROPOSE_TIP');
    expect(resolveRecoveryAction('TIP', false, false)).toBe('AWAIT_NEC');
    expect(resolveRecoveryAction('TIP', false, true)).toBe('FRESH_WITH_NEC');
    expect(resolveRecoveryAction('QC', false, false)).toBe('FRESH_NO_TIP');
    expect(resolveRecoveryAction('QC', true, true)).toBe('FRESH_NO_TIP');
  });

  it('computes delayed execution seq_num - 3 clamped at zero', () => {
    expect(getExecutedSeqNum(100)).toBe(97);
    expect(getExecutedSeqNum(3)).toBe(0);
    expect(getExecutedSeqNum(2)).toBe(0);
    expect(getExecutedSeqNum(0)).toBe(0);
  });
});

describe('MonadSimulation ProtocolEngine across all 6 scenarios', () => {
  const allScenarioIds: readonly MonadScenarioId[] = [
    'live-loop',
    'happy-2chain',
    'timeout-tc',
    'tail-fork-repropose',
    'nec-recovery',
    'non-consecutive-pause',
  ];

  it('registers exactly the 6 MonadBFT scenarios and produces deterministic output', () => {
    expect(MONAD_SCENARIOS.map((s) => s.id)).toEqual(allScenarioIds);

    const engineA = createMonadEngine('happy-2chain', 143);
    const engineB = createMonadEngine('happy-2chain', 143);

    expect(engineA).toBeInstanceOf(MonadSimulation);
    expect(engineA.chainId).toBe('monad-bft');

    const stepA = engineA.step(5_500);
    const stepB = engineB.step(5_500);
    expect(stepA).toEqual(stepB);
  });

  it('populates complete ProtocolFrame structure and inspectables across all 6 scenarios', () => {
    const engine = createMonadEngine('live-loop', 143);

    for (const scenarioId of allScenarioIds) {
      const startFrame = engine.setScenario(scenarioId);
      expect(startFrame.chainId).toBe('monad-bft');
      expect(startFrame.mascotSpecies).toBe('hedgehog');
      expect(startFrame.accent).toEqual(MONAD_ACCENT);
      expect(startFrame.scenarioId).toBe(scenarioId);
      expect(startFrame.visualDurationMs).toBe(VISUAL_DURATION_MS);
      expect(startFrame.phases).toHaveLength(4);
      expect(startFrame.producers).toHaveLength(4);
      expect(startFrame.tier3.graphNodes.length).toBeGreaterThanOrEqual(4);
      expect(startFrame.tier4.ribbon.length).toBeGreaterThanOrEqual(4);
      expect(startFrame.tier4.footerCells).toHaveLength(4);

      const midFrame = engine.seek(4_200);
      expect(midFrame.activePhaseIndex).toBe(2);
      expect(midFrame.flyingPackets.length).toBeGreaterThan(0);

      for (const producer of midFrame.producers) {
        expect(producer.inspect.id.length).toBeGreaterThan(0);
        expect(producer.inspect.references.length).toBeGreaterThan(0);
      }
      expect(midFrame.voters.inspect.references.length).toBeGreaterThan(0);
      expect(midFrame.tier1.inspect.references.length).toBeGreaterThan(0);
      expect(midFrame.tier2.inspect.references.length).toBeGreaterThan(0);
      expect(midFrame.tier3.inspect.references.length).toBeGreaterThan(0);

      for (const node of midFrame.tier3.graphNodes) {
        expect(node.inspect.id.length).toBeGreaterThan(0);
        expect(node.inspect.references.length).toBeGreaterThan(0);
      }
      for (const block of midFrame.tier4.ribbon) {
        expect(block.inspect.id.length).toBeGreaterThan(0);
      }
      for (const cell of midFrame.tier4.footerCells) {
        expect(cell.pips).toHaveLength(3);
        expect(cell.inspect.references.length).toBeGreaterThan(0);
      }
    }
  });

  it('finalizes in happy-2chain with 300ms real clock and seq_num - 3 execution lag', () => {
    const engine = createMonadEngine('happy-2chain', 143);
    const startSeq = engine.getSeqNum();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 16; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    expect(collected.some((e) => e.kind === 'PROPOSAL')).toBe(true);
    expect(collected.some((e) => e.kind === 'QUORUM')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);
    expect(engine.getSeqNum()).toBe(startSeq + 1);

    const lateFrame = engine.seek(7_500);
    expect(lateFrame.realTimeDisplay).toContain('/ 300ms');
    expect(lateFrame.tier3.sealLabel).toBe('FINAL');
    expect(lateFrame.tier4.subtitle).toContain(
      `#${getExecutedSeqNum(engine.getSeqNum())}`,
    );
  });

  it('emits FAULT and TIMEOUT without FINALIZED or seq_num advance in timeout-tc', () => {
    const engine = createMonadEngine('timeout-tc', 143);
    const startSeq = engine.getSeqNum();
    const startRound = engine.getRound();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 700ms');
    expect(lateFrame.tier2.parcelState).toBe('withheld');
    expect(lateFrame.tier3.sealLabel).toBe('TC');
    expect(collected.some((e) => e.kind === 'FAULT')).toBe(true);
    expect(collected.some((e) => e.kind === 'TIMEOUT')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(false);

    engine.advanceRound();
    expect(engine.getRound()).toBe(startRound + 1);
    expect(engine.getSeqNum()).toBe(startSeq);
  });

  it('re-proposes surviving Tip and skips vote_pace in tail-fork-repropose', () => {
    const engine = createMonadEngine('tail-fork-repropose', 143);
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.tier1.cardHeadline).toContain('Re-propose Tip');
    expect(lateFrame.tier1.cardFooter).toContain('skips 300ms pace');
    expect(lateFrame.tier3.sealLabel).toBe('REPROP');
    expect(
      collected.some((e) => e.callout.includes('re-proposed coherent Tip')),
    ).toBe(true);
  });

  it('locks Safety::no_endorse and forms > 2/3 NEC in nec-recovery', () => {
    const engine = createMonadEngine('nec-recovery', 143);
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 700ms');
    expect(lateFrame.tier3.sealLabel).toBe('NEC');
    expect(
      lateFrame.tier3.graphNodes.some((node) => node.label.includes('NEC')),
    ).toBe(true);
    expect(
      collected.some((e) => e.callout.includes('Safety::no_endorse')),
    ).toBe(true);
    expect(
      collected.some((e) => e.callout.includes('NoEndorsementCertificate')),
    ).toBe(true);
  });

  it('forms QC while pausing 2-chain finality in non-consecutive-pause', () => {
    const engine = createMonadEngine('non-consecutive-pause', 143);
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.tier3.sealLabel).toBe('PAUSE');
    expect(collected.some((e) => e.kind === 'QUORUM')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(false);
    expect(
      collected.some((e) => e.callout.includes('finality paused')),
    ).toBe(true);
  });

  it('cycles through multiple MonadBFT modes in live-loop without duplicating seek events', () => {
    const engine = createMonadEngine('live-loop', 143);
    engine.seek(5_500);
    const afterSeekStep = engine.step(200);
    expect(afterSeekStep.events).toHaveLength(0);

    const seenSeals = new Set<string>();
    for (let roundIdx = 0; roundIdx < 8; roundIdx += 1) {
      const lateFrame = engine.seek(7_200);
      seenSeals.add(lateFrame.tier3.sealLabel);
      engine.advanceRound();
    }

    expect(seenSeals.has('FINAL')).toBe(true);
    expect(seenSeals.has('TC')).toBe(true);
    expect(seenSeals.has('REPROP')).toBe(true);
    expect(seenSeals.has('NEC')).toBe(true);
    expect(seenSeals.has('PAUSE')).toBe(true);
  });

  it('keeps producer, voter, and tier inspectable IDs stable across round rollovers', () => {
    const engine = createMonadEngine('live-loop', 143);
    const frameA = engine.getFrame();
    engine.advanceRound();
    const frameB = engine.getFrame();

    expect(frameA.producers.map((p) => p.inspect.id)).toEqual([
      'monad-validator-molandak',
      'monad-validator-chog',
      'monad-validator-moyaki',
      'monad-validator-salmonad',
    ]);
    expect(frameB.producers.map((p) => p.inspect.id)).toEqual(
      frameA.producers.map((p) => p.inspect.id),
    );
    expect(frameA.voters.inspect.id).toBe('monad-voters');
    expect(frameB.voters.inspect.id).toBe('monad-voters');
    expect(frameA.tier1.inspect.id).toBe('monad-tier1');
    expect(frameB.tier1.inspect.id).toBe('monad-tier1');
    expect(frameA.tier2.inspect.id).toBe('monad-tier2');
    expect(frameB.tier2.inspect.id).toBe('monad-tier2');
    expect(frameA.tier3.inspect.id).toBe('monad-tier3');
    expect(frameB.tier3.inspect.id).toBe('monad-tier3');
  });

  it('ranks TIP(r-1) above QC(r-2) in tail-fork-repropose and never uses TIMEOUT_TC as parentQcRound', () => {
    const engine = createMonadEngine('tail-fork-repropose', 143);
    const initialFrame = engine.seek(7_000);
    const winnerRow = initialFrame.tier3.inspect.rows.find(
      (row) => row.label === 'HighExtend Winner',
    );
    expect(winnerRow?.value).toBe('TIP(103)');

    const live = createMonadEngine('live-loop', 143);
    const timeoutRounds = new Set<number>();
    for (let i = 0; i < 16; i += 1) {
      const frame = live.seek(7_200);
      const currentRound = live.getRound();
      const parentQcRow = frame.tier1.inspect.rows.find(
        (row) => row.label === 'Parent QC Round',
      );
      const match = parentQcRow?.value.match(/^QC\((\d+)\)$/);
      expect(match).not.toBeNull();
      const parentQcRound = Number(match![1]);
      expect(timeoutRounds.has(parentQcRound)).toBe(false);

      if (frame.tier3.sealLabel === 'TC') {
        timeoutRounds.add(currentRound);
      }
      live.advanceRound();
    }
    expect(timeoutRounds.size).toBeGreaterThan(0);
  });
});

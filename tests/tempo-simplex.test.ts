import { describe, expect, it } from 'vitest';
import {
  BYZANTINE_PEER_BLOCK_HOURS,
  CERTIFICATION_TIMEOUT_MS,
  COMMONWARE_COMMIT,
  COMMONWARE_CONSENSUS_VERSION,
  COMMONWARE_REPO,
  DEFAULT_BLOCK_GAS_LIMIT,
  DEFAULT_TARGET_BLOCK_TIME_MS,
  LEADER_TIMEOUT_MS,
  SKIP_TIMEOUT_MS,
  SUBBLOCKS_SHARED_GAS_LIMIT,
  TEMPO_ACCENT,
  TEMPO_COMMIT,
  TEMPO_CONSENSUS_NAMESPACE,
  TEMPO_EPOCH_LENGTH,
  TEMPO_GUIDE,
  TEMPO_MAINNET_CHAIN_ID,
  TEMPO_MAX_PEERS,
  TEMPO_REFS,
  TEMPO_REPO,
  TEMPO_SCENARIOS,
  TEMPO_SPEC,
  TEMPO_T1_GENERAL_GAS_LIMIT,
  TIMEOUT_RETRY_MS,
  TempoSimulation,
  VIEW_RETENTION,
  VISUAL_DURATION_MS,
  canCastFinalize,
  computePaymentLaneGas,
  createTempoEngine,
  detectSimplexFault,
  hasSimplexQuorum,
  maxFaults,
  shouldSkipInactiveLeader,
  simplexQuorum,
  validateSimplexTimeouts,
  type SimplexVote,
  type TempoScenarioId,
} from '../src/chains/tempo/index.ts';
import type { ProtocolEvent } from '../src/core/protocol.ts';

describe('Tempo Presto & Commonware Simplex authoritative constants', () => {
  it('matches tempoxyz/tempo and commonware-consensus 2026.11.0 mainnet parameters', () => {
    expect(TEMPO_MAINNET_CHAIN_ID).toBe(4217);
    expect(TEMPO_EPOCH_LENGTH).toBe(21_600);
    expect(TEMPO_CONSENSUS_NAMESPACE).toBe('TEMPO');
    expect(TEMPO_MAX_PEERS).toBe(128);
    expect(DEFAULT_TARGET_BLOCK_TIME_MS).toBe(550);
    expect(LEADER_TIMEOUT_MS).toBe(1_200);
    expect(CERTIFICATION_TIMEOUT_MS).toBe(2_000);
    expect(TIMEOUT_RETRY_MS).toBe(10_000);
    expect(SKIP_TIMEOUT_MS).toBe(11_200);
    expect(VIEW_RETENTION).toBe(256);
    expect(BYZANTINE_PEER_BLOCK_HOURS).toBe(4);
    expect(TEMPO_T1_GENERAL_GAS_LIMIT).toBe(30_000_000);
    expect(SUBBLOCKS_SHARED_GAS_LIMIT).toBe(0);
    expect(COMMONWARE_CONSENSUS_VERSION).toBe('2026.11.0');
    expect(VISUAL_DURATION_MS).toBe(8_000);
    expect(TEMPO_ACCENT).toEqual({
      primaryLight: '#B8453B',
      primaryDark: '#F7A69C',
      softLight: '#FDE8E5',
      softDark: '#472524',
    });
  });

  it('pins references to authoritative Tempo and Commonware commits and documents honest mascot/T4 notes', () => {
    for (const ref of Object.values(TEMPO_REFS)) {
      expect([TEMPO_REPO, COMMONWARE_REPO]).toContain(ref.repo);
      if (ref.repo === TEMPO_REPO) {
        expect(ref.commit).toBe(TEMPO_COMMIT);
      } else {
        expect(ref.commit).toBe(COMMONWARE_COMMIT);
      }
      expect(ref.file.length).toBeGreaterThan(0);
      expect(ref.symbol.length).toBeGreaterThan(0);
    }
    expect(TEMPO_REFS.n3f1Quorum.line).toBe(58);
    expect(TEMPO_REFS.voterRoundSafety.line).toBe(16);
    expect(TEMPO_GUIDE.mascotNote.toLowerCase()).toContain('no official mascot');
    expect(
      TEMPO_SPEC.notes.some(
        (note) =>
          note.summary.includes('0x5b') &&
          note.summary.includes('shared_gas_limit = 0'),
      ),
    ).toBe(true);
  });
});

describe('Simplex BFT & Tempo pure protocol rules', () => {
  it('computes N3f1 maxFaults and simplexQuorum (n=4->3, n=7->5, n=10->7)', () => {
    expect(maxFaults(4)).toBe(1);
    expect(simplexQuorum(4)).toBe(3);

    expect(maxFaults(7)).toBe(2);
    expect(simplexQuorum(7)).toBe(5);

    expect(maxFaults(10)).toBe(3);
    expect(simplexQuorum(10)).toBe(7);

    expect(maxFaults(1)).toBe(0);
    expect(simplexQuorum(1)).toBe(1);
    expect(maxFaults(0)).toBe(0);
    expect(simplexQuorum(0)).toBe(0);

    expect(hasSimplexQuorum(2, 4)).toBe(false);
    expect(hasSimplexQuorum(3, 4)).toBe(true);
    expect(hasSimplexQuorum(4, 7)).toBe(false);
    expect(hasSimplexQuorum(5, 7)).toBe(true);
    expect(hasSimplexQuorum(6, 10)).toBe(false);
    expect(hasSimplexQuorum(7, 10)).toBe(true);
    expect(hasSimplexQuorum(1, 0)).toBe(false);
  });

  it('enforces Simplex startup timeout invariants', () => {
    const validResult = validateSimplexTimeouts(
      LEADER_TIMEOUT_MS,
      CERTIFICATION_TIMEOUT_MS,
      TIMEOUT_RETRY_MS,
      SKIP_TIMEOUT_MS,
    );
    expect(validResult.valid).toBe(true);
    expect(validResult.violations).toHaveLength(0);

    expect(
      validateSimplexTimeouts(0, 2_000, 10_000, 11_200).violations,
    ).toContain('LEADER_NOT_POSITIVE');
    expect(
      validateSimplexTimeouts(1_200, 2_000, 0, 11_200).violations,
    ).toContain('RETRY_NOT_POSITIVE');
    expect(
      validateSimplexTimeouts(2_000, 2_000, 10_000, 11_200).violations,
    ).toContain('LEADER_NOT_LESS_THAN_CERT');
    expect(
      validateSimplexTimeouts(1_200, 11_200, 10_000, 11_200).violations,
    ).toContain('CERT_NOT_LESS_THAN_SKIP');
    expect(
      validateSimplexTimeouts(1_200, 2_000, 11_200, 11_200).violations,
    ).toContain('RETRY_NOT_LESS_THAN_SKIP');
    expect(
      validateSimplexTimeouts(Number.NaN, 2_000, 10_000, 11_200).violations,
    ).toContain('NON_FINITE');
  });

  it('enforces Simplex safety invariant in canCastFinalize', () => {
    expect(canCastFinalize(true, true, false, false)).toBe(true);
    expect(canCastFinalize(true, true, true, false)).toBe(false);
    expect(canCastFinalize(true, true, false, true)).toBe(false);
    expect(canCastFinalize(false, true, false, false)).toBe(false);
    expect(canCastFinalize(true, false, false, false)).toBe(false);
    expect(canCastFinalize(true, true, true, true)).toBe(false);
  });

  it('detects all three Byzantine fault proof types and passes honest vote sets', () => {
    const honestVotes: readonly SimplexVote[] = [
      { kind: 'NOTARIZE', validatorId: 'presto-finch', view: 10, payloadHash: '0xaaa' },
      { kind: 'NOTARIZE', validatorId: 'presto-finch', view: 10, payloadHash: '0xaaa' },
      { kind: 'FINALIZE', validatorId: 'presto-finch', view: 10, payloadHash: '0xaaa' },
      { kind: 'NULLIFY', validatorId: 'presto-finch', view: 11 },
      { kind: 'NOTARIZE', validatorId: 'vrf-chorus', view: 10, payloadHash: '0xaaa' },
      { kind: 'FINALIZE', validatorId: 'vrf-chorus', view: 10, payloadHash: '0xaaa' },
    ];
    expect(detectSimplexFault(honestVotes)).toBe('NONE');

    const conflictingNotarize: readonly SimplexVote[] = [
      { kind: 'NOTARIZE', validatorId: 'presto-finch', view: 10, payloadHash: '0xaaa' },
      { kind: 'NOTARIZE', validatorId: 'presto-finch', view: 10, payloadHash: '0xbbb' },
    ];
    expect(detectSimplexFault(conflictingNotarize)).toBe('CONFLICTING_NOTARIZE');

    const conflictingFinalize: readonly SimplexVote[] = [
      { kind: 'FINALIZE', validatorId: 'vrf-chorus', view: 10, payloadHash: '0xaaa' },
      { kind: 'FINALIZE', validatorId: 'vrf-chorus', view: 10, payloadHash: '0xccc' },
    ];
    expect(detectSimplexFault(conflictingFinalize)).toBe('CONFLICTING_FINALIZE');

    const nullifyFinalize: readonly SimplexVote[] = [
      { kind: 'NULLIFY', validatorId: 'path-usd', view: 12 },
      { kind: 'FINALIZE', validatorId: 'path-usd', view: 12, payloadHash: '0xddd' },
    ];
    expect(detectSimplexFault(nullifyFinalize)).toBe('NULLIFY_FINALIZE');
  });

  it('enforces 30M general gas cap reserving remaining block gas for TIP-20 payment lanes', () => {
    const congested = computePaymentLaneGas(DEFAULT_BLOCK_GAS_LIMIT, 48_000_000);
    expect(congested.generalGasCap).toBe(30_000_000);
    expect(congested.generalGasUsed).toBe(30_000_000);
    expect(congested.paymentLaneGasReserved).toBe(70_000_000);
    expect(congested.generalGasPct).toBe(30);
    expect(congested.paymentLanePct).toBe(70);
    expect(congested.generalCapReached).toBe(true);

    const light = computePaymentLaneGas(DEFAULT_BLOCK_GAS_LIMIT, 18_000_000);
    expect(light.generalGasUsed).toBe(18_000_000);
    expect(light.paymentLaneGasReserved).toBe(82_000_000);
    expect(light.generalCapReached).toBe(false);

    const smallBlock = computePaymentLaneGas(20_000_000, 25_000_000);
    expect(smallBlock.generalGasCap).toBe(20_000_000);
    expect(smallBlock.generalGasUsed).toBe(20_000_000);
    expect(smallBlock.paymentLaneGasReserved).toBe(0);
    expect(smallBlock.generalCapReached).toBe(true);
  });

  it('triggers inactive leader skip at exact 11,200ms threshold', () => {
    expect(shouldSkipInactiveLeader(0)).toBe(false);
    expect(shouldSkipInactiveLeader(LEADER_TIMEOUT_MS)).toBe(false);
    expect(shouldSkipInactiveLeader(SKIP_TIMEOUT_MS - 1)).toBe(false);
    expect(shouldSkipInactiveLeader(SKIP_TIMEOUT_MS)).toBe(true);
    expect(shouldSkipInactiveLeader(SKIP_TIMEOUT_MS + 1_000)).toBe(true);
    expect(shouldSkipInactiveLeader(5_000, 5_000)).toBe(true);
    expect(shouldSkipInactiveLeader(4_999, 5_000)).toBe(false);
  });
});

describe('TempoSimulation ProtocolEngine across all 6 scenarios', () => {
  const allScenarioIds: readonly TempoScenarioId[] = [
    'live-loop',
    'happy-3hop',
    'offline-nullify',
    'late-notarize-race',
    'byzantine-fault',
    'dkg-payment-lane',
  ];

  it('registers all 6 Tempo scenarios and produces deterministic output', () => {
    expect(TEMPO_SCENARIOS.map((s) => s.id)).toEqual(allScenarioIds);

    const engineA = createTempoEngine('happy-3hop', 4217);
    const engineB = createTempoEngine('happy-3hop', 4217);

    expect(engineA).toBeInstanceOf(TempoSimulation);
    expect(engineA.chainId).toBe('tempo-simplex');

    const stepA = engineA.step(5_400);
    const stepB = engineB.step(5_400);
    expect(stepA).toEqual(stepB);
  });

  it('populates complete ProtocolFrame structure and inspectables across all 6 scenarios', () => {
    const engine = createTempoEngine('live-loop', 4217);

    for (const scenarioId of allScenarioIds) {
      const startFrame = engine.setScenario(scenarioId);
      expect(startFrame.chainId).toBe('tempo-simplex');
      expect(startFrame.mascotSpecies).toBe('finch');
      expect(startFrame.accent).toEqual(TEMPO_ACCENT);
      expect(startFrame.scenarioId).toBe(scenarioId);
      expect(startFrame.visualDurationMs).toBe(VISUAL_DURATION_MS);
      expect(startFrame.phases).toHaveLength(4);
      expect(startFrame.producers).toHaveLength(4);
      expect(startFrame.producers.map((p) => p.name)).toEqual([
        'PrestoFinch',
        'VrfChorus',
        'PathUsd',
        'SimplexOne',
      ]);
      expect(startFrame.tier3.graphNodes.length).toBeGreaterThanOrEqual(4);
      expect(startFrame.tier4.ribbon.length).toBeGreaterThanOrEqual(4);
      expect(startFrame.tier4.footerCells).toHaveLength(4);

      const midFrame = engine.seek(4_600);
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
        expect(block.inspect.references.length).toBeGreaterThan(0);
      }
      for (const cell of midFrame.tier4.footerCells) {
        expect(cell.pips).toHaveLength(3);
        expect(cell.inspect.references.length).toBeGreaterThan(0);
      }
    }
  });

  it('achieves 550ms 3-hop finality and recursively finalizes notarized ancestors in happy-3hop', () => {
    const engine = createTempoEngine('happy-3hop', 4217);
    const startHeight = engine.getBlockHeight();
    expect(engine.getHistory().some((entry) => entry.status === 'NOTARIZED')).toBe(
      true,
    );

    const collected: ProtocolEvent[] = [];
    for (let i = 0; i < 16; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    expect(collected.some((e) => e.kind === 'PROPOSAL')).toBe(true);
    expect(collected.some((e) => e.kind === 'QUORUM')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);
    expect(
      collected.some((e) => e.callout.includes('recursively finalized')),
    ).toBe(true);
    expect(engine.getBlockHeight()).toBe(startHeight + 1);
    expect(engine.getHistory().every((entry) => entry.status === 'FINALIZED')).toBe(
      true,
    );

    const lateFrame = engine.seek(7_400);
    expect(lateFrame.realTimeDisplay).toContain('/ 550ms');
    expect(lateFrame.realCadenceTag).toContain('550ms view · slow-mo');
    expect(lateFrame.tier3.sealLabel).toBe('FINAL');
  });

  it('nullifies offline leader at 1200ms without finalizing or advancing block height in offline-nullify', () => {
    const engine = createTempoEngine('offline-nullify', 4217);
    const startView = engine.getView();
    const startHeight = engine.getBlockHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 1200ms');
    expect(lateFrame.tier2.parcelState).toBe('withheld');
    expect(lateFrame.tier3.sealLabel).toBe('NULL');
    expect(collected.some((e) => e.kind === 'TIMEOUT')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(false);

    engine.advanceRound();
    expect(engine.getView()).toBe(startView + 1);
    expect(engine.getBlockHeight()).toBe(startHeight);
  });

  it('blocks Finalize(c, v) after Nullify(v) in late-notarize-race while keeping block notarized', () => {
    const engine = createTempoEngine('late-notarize-race', 4217);
    const startHeight = engine.getBlockHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.realTimeDisplay).toContain('/ 2000ms');
    expect(lateFrame.tier3.sealLabel).toBe('GUARD');
    expect(collected.some((e) => e.kind === 'QUORUM')).toBe(true);
    expect(collected.some((e) => e.kind === 'TIMEOUT')).toBe(true);
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(false);
    expect(
      collected.some((e) => e.callout.includes('alreadyNullified = true')),
    ).toBe(true);

    engine.advanceRound();
    expect(engine.getBlockHeight()).toBe(startHeight + 1);
    const lastRecord = engine.getHistory().at(-1);
    expect(lastRecord?.status).toBe('NOTARIZED');
    expect(lastRecord?.finalized).toBe(false);
  });

  it('detects ConflictingNotarize, isolates Byzantine fork, and blocks peer for 4h in byzantine-fault', () => {
    const engine = createTempoEngine('byzantine-fault', 4217);
    const startHeight = engine.getBlockHeight();
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.tier3.sealLabel).toBe('FAULT');
    expect(
      lateFrame.tier3.graphNodes.some((node) => node.label.includes('BAN 4h')),
    ).toBe(true);
    expect(collected.some((e) => e.kind === 'FAULT')).toBe(true);
    expect(collected.some((e) => e.callout.includes('ConflictingNotarize'))).toBe(
      true,
    );
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(false);

    engine.advanceRound();
    expect(engine.getBlockHeight()).toBe(startHeight);
    expect(engine.getHistory().at(-1)?.status).toBe('FAULT_BLOCKED');
  });

  it('clamps general gas at 30M reserving 70M TIP-20 payment lane and commits DKG outcome in dkg-payment-lane', () => {
    const engine = createTempoEngine('dkg-payment-lane', 4217);
    const collected: ProtocolEvent[] = [];

    for (let i = 0; i < 15; i += 1) {
      const res = engine.step(500);
      collected.push(...res.events);
    }

    const lateFrame = engine.getFrame();
    expect(lateFrame.tier1.sealLabel).toBe('30MCAP');
    expect(lateFrame.tier1.cardFooter).toContain('30.0M');
    expect(lateFrame.tier1.cardFooter).toContain('70.0M');
    expect(lateFrame.tier3.sealLabel).toBe('DKG OK');
    expect(lateFrame.tier4.footerCells[0]?.badge).toBe('OUTCOME');
    expect(collected.some((e) => e.kind === 'FINALIZED')).toBe(true);
  });

  it('cycles through all Tempo Simplex modes in live-loop without duplicating seek events', () => {
    const engine = createTempoEngine('live-loop', 4217);
    engine.seek(5_200);
    const afterSeekStep = engine.step(200);
    expect(afterSeekStep.events).toHaveLength(0);

    const seenSeals = new Set<string>();
    for (let i = 0; i < 8; i += 1) {
      const lateFrame = engine.seek(7_400);
      seenSeals.add(lateFrame.tier3.sealLabel);
      engine.advanceRound();
    }

    expect(seenSeals.has('FINAL')).toBe(true);
    expect(seenSeals.has('DKG OK')).toBe(true);
    expect(seenSeals.has('NULL')).toBe(true);
    expect(seenSeals.has('GUARD')).toBe(true);
    expect(seenSeals.has('FAULT')).toBe(true);
  });

  it('keeps producer, voter, and tier inspectable IDs stable across view rollovers', () => {
    const engine = createTempoEngine('live-loop', 4217);
    const frameA = engine.getFrame();
    engine.advanceRound();
    const frameB = engine.getFrame();

    expect(frameA.producers.map((p) => p.inspect.id)).toEqual([
      'tempo-validator-presto-finch',
      'tempo-validator-vrf-chorus',
      'tempo-validator-path-usd',
      'tempo-validator-simplex-one',
    ]);
    expect(frameB.producers.map((p) => p.inspect.id)).toEqual(
      frameA.producers.map((p) => p.inspect.id),
    );
    expect(frameA.voters.inspect.id).toBe('tempo-voters');
    expect(frameB.voters.inspect.id).toBe('tempo-voters');
    expect(frameA.tier1.inspect.id).toBe('tempo-tier1');
    expect(frameB.tier1.inspect.id).toBe('tempo-tier1');
    expect(frameA.tier2.inspect.id).toBe('tempo-tier2');
    expect(frameB.tier2.inspect.id).toBe('tempo-tier2');
    expect(frameA.tier3.inspect.id).toBe('tempo-tier3');
    expect(frameB.tier3.inspect.id).toBe('tempo-tier3');
  });

  it('describes byzantine-fault withholding Finalize and sealing a 3/4 Nullification', () => {
    const faultScenario = TEMPO_SCENARIOS.find((s) => s.id === 'byzantine-fault');
    expect(faultScenario).toBeDefined();
    expect(faultScenario!.summary).toContain('canCastFinalize === false');
    expect(faultScenario!.summary).toContain('3/4 Nullification');
    expect(faultScenario!.watchFor).toContain('canCastFinalize === false');
    expect(faultScenario!.watchFor).toContain('3/4 Nullification');
  });
});

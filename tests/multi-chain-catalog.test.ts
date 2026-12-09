import { describe, expect, it } from 'vitest';
import {
  GLAMSTERDAM_SCENARIOS,
  GlamsterdamSimulation,
} from '../src/chains/ethereum-glamsterdam/index.ts';
import {
  LIVE_CHAINS,
  createProtocolEngine,
  getLiveChainEntry,
  isProtocolChainId,
  resolveChainFromHash,
  type ProtocolChainId,
} from '../src/core/liveCatalog.ts';
import type { LiveChainId } from '../src/core/protocol.ts';
import { CHAIN_LOGO_PATHS } from '../src/ui/chainLogos.ts';
import { formatClientRefUrl } from '../src/ui/drawer.ts';

const EXPECTED_CHAIN_ORDER: readonly LiveChainId[] = [
  'ethereum-glamsterdam',
  'monad-bft',
  'solana-alpenglow',
  'bsc-parlia',
  'tempo-simplex',
  'hyperliquid-bft',
  'sei-giga',
];

const PROTOCOL_CHAINS: readonly ProtocolChainId[] = [
  'monad-bft',
  'solana-alpenglow',
  'bsc-parlia',
  'tempo-simplex',
  'hyperliquid-bft',
  'sei-giga',
];

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

describe('Multi-chain live catalog', () => {
  it('lists all 7 live consensus chains in canonical order with unique ids, hashes, and accents', () => {
    expect(LIVE_CHAINS.map((entry) => entry.id)).toEqual(EXPECTED_CHAIN_ORDER);

    const ids = new Set(LIVE_CHAINS.map((entry) => entry.id));
    const hashes = new Set(LIVE_CHAINS.map((entry) => entry.hash));
    const lightAccents = new Set(LIVE_CHAINS.map((entry) => entry.accent.primaryLight));
    const darkAccents = new Set(LIVE_CHAINS.map((entry) => entry.accent.primaryDark));

    expect(ids.size).toBe(7);
    expect(hashes.size).toBe(7);
    expect(lightAccents.size).toBe(7);
    expect(darkAccents.size).toBe(7);

    for (const entry of LIVE_CHAINS) {
      expect(getLiveChainEntry(entry.id)).toBe(entry);
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.forkName.length).toBeGreaterThan(0);
      expect(entry.specButtonLabel.length).toBeGreaterThan(0);
      expect(entry.mascotName.length).toBeGreaterThan(0);
      expect(entry.cadenceLabel.length).toBeGreaterThan(0);
      expect(entry.clientRef.length).toBeGreaterThan(0);
      expect(entry.clientUrl.startsWith('https://')).toBe(true);
      expect(entry.accent.primaryLight).toMatch(HEX_COLOR_RE);
      expect(entry.accent.primaryDark).toMatch(HEX_COLOR_RE);
      expect(entry.accent.softLight).toMatch(HEX_COLOR_RE);
      expect(entry.accent.softDark).toMatch(HEX_COLOR_RE);
    }
  });

  it('resolves chain ids from URL hashes and defaults cleanly on empty or unknown hashes', () => {
    expect(resolveChainFromHash('#ethereum')).toBe('ethereum-glamsterdam');
    expect(resolveChainFromHash('#monad')).toBe('monad-bft');
    expect(resolveChainFromHash('#solana')).toBe('solana-alpenglow');
    expect(resolveChainFromHash('#bsc')).toBe('bsc-parlia');
    expect(resolveChainFromHash('#tempo')).toBe('tempo-simplex');
    expect(resolveChainFromHash('#hyperliquid')).toBe('hyperliquid-bft');
    expect(resolveChainFromHash('#sei')).toBe('sei-giga');

    expect(resolveChainFromHash('MONAD')).toBe('monad-bft');
    expect(resolveChainFromHash('#/sei-giga')).toBe('sei-giga');
    expect(resolveChainFromHash('')).toBe('ethereum-glamsterdam');
    expect(resolveChainFromHash('#unknown-chain')).toBe('ethereum-glamsterdam');
  });

  it('distinguishes Ethereum from the 6 ProtocolEngine chains', () => {
    expect(isProtocolChainId('ethereum-glamsterdam')).toBe(false);
    for (const chainId of PROTOCOL_CHAINS) {
      expect(isProtocolChainId(chainId)).toBe(true);
    }
  });

  it('defines distinct non-empty inline SVG logo geometry for all 7 chains', () => {
    expect(Object.keys(CHAIN_LOGO_PATHS).sort()).toEqual([...EXPECTED_CHAIN_ORDER].sort());
    const signatures = new Set<string>();
    for (const chainId of EXPECTED_CHAIN_ORDER) {
      const paths = CHAIN_LOGO_PATHS[chainId];
      expect(paths.length).toBeGreaterThan(0);
      for (const path of paths) {
        expect(path.d.trim().length).toBeGreaterThan(4);
      }
      signatures.add(paths.map((p) => p.d).join('|'));
    }
    expect(signatures.size).toBe(7);
  });
});

describe('Ethereum Glamsterdam live engine parity', () => {
  it('instantiates, steps, seeks, advances slot, and switches scenarios', () => {
    const sim = new GlamsterdamSimulation('live-loop', 20261208);
    expect(GLAMSTERDAM_SCENARIOS.length).toBeGreaterThanOrEqual(6);

    const initial = sim.getSnapshot();
    expect(initial.slot).toBeGreaterThanOrEqual(0);

    const sought = sim.seek(6500);
    expect(sought.quarter).toBe('Q3_PAYLOAD_REVEAL');

    const advanced = sim.advanceSlot();
    expect(advanced.snapshot.slot).toBe(initial.slot + 1);

    const switched = sim.setScenario('late-payload-empty');
    expect(switched.scenario).toBe('late-payload-empty');
    expect(sim.inspect({ kind: 'block' })).not.toBeNull();
  });
});

describe('All 6 ProtocolEngine chains', () => {
  for (const chainId of PROTOCOL_CHAINS) {
    it(`${chainId}: instantiates, steps, seeks, advances, switches scenarios, and yields valid Guide/Spec/Inspectables`, () => {
      const engine = createProtocolEngine(chainId);
      expect(engine.chainId).toBe(chainId);
      expect(engine.scenarios.length).toBeGreaterThanOrEqual(6);

      const initial = engine.getFrame();
      expect(initial.chainId).toBe(chainId);
      expect(initial.phases.length).toBeGreaterThanOrEqual(4);
      expect(initial.visualDurationMs).toBeGreaterThan(0);

      const stepSize = Math.max(100, Math.floor(initial.visualDurationMs / 8));
      let elapsed = 0;
      let totalEvents = 0;
      while (elapsed < initial.visualDurationMs + stepSize) {
        const res = engine.step(stepSize);
        totalEvents += res.events.length;
        elapsed += stepSize;
      }
      expect(totalEvents).toBeGreaterThan(0);

      const midMs = Math.floor(initial.visualDurationMs * 0.6);
      const sought = engine.seek(midMs);
      expect(sought.visualTimeMs).toBe(midMs);
      expect(sought.activePhaseIndex).toBeGreaterThanOrEqual(0);
      expect(sought.activePhaseIndex).toBeLessThan(sought.phases.length);

      const beforeAdvance = engine.getFrame().roundLabel;
      const advanced = engine.advanceRound();
      expect(advanced.frame.roundLabel).not.toBe(beforeAdvance);

      for (const scenario of engine.scenarios) {
        const switched = engine.setScenario(scenario.id);
        expect(switched.scenarioId).toBe(scenario.id);
      }

      const frame = engine.setScenario(engine.scenarios[0]!.id);
      expect(frame.guide.title.length).toBeGreaterThan(0);
      expect(frame.guide.whyBody.length).toBeGreaterThan(0);
      expect(frame.guide.clockItems.length).toBeGreaterThan(0);
      expect(frame.guide.castItems.length).toBeGreaterThan(0);
      expect(frame.guide.references.length).toBeGreaterThan(0);

      expect(frame.spec.chainName.length).toBeGreaterThan(0);
      expect(frame.spec.forkName.length).toBeGreaterThan(0);
      expect(frame.spec.clientRef.length).toBeGreaterThan(0);
      expect(frame.spec.features.length).toBeGreaterThan(0);
      expect(frame.spec.references.length).toBeGreaterThan(0);

      expect(frame.producers.length).toBeGreaterThan(0);
      expect(frame.tier3.graphNodes.length).toBeGreaterThan(0);
      expect(frame.tier4.ribbon.length).toBeGreaterThan(0);
      expect(frame.tier4.footerCells.length).toBeGreaterThan(0);

      const inspectables = [
        frame.producers[0]!.inspect,
        frame.voters.inspect,
        frame.tier1.inspect,
        frame.tier2.inspect,
        frame.tier3.inspect,
        frame.tier3.graphNodes[0]!.inspect,
        frame.tier4.ribbon[0]!.inspect,
        frame.tier4.footerCells[0]!.inspect,
      ];

      for (const item of inspectables) {
        expect(item.id.length).toBeGreaterThan(0);
        expect(item.title.length).toBeGreaterThan(0);
        expect(item.explainer.length).toBeGreaterThan(0);
        expect(item.rows.length).toBeGreaterThan(0);
        for (const ref of item.references) {
          const url = formatClientRefUrl(ref);
          expect(url.startsWith('https://')).toBe(true);
          expect(url.includes(' ')).toBe(false);
        }
      }
    });
  }
});

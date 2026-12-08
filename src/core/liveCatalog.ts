import { createBscEngine } from '../chains/bsc/index.ts';
import { createHyperliquidEngine } from '../chains/hyperliquid/index.ts';
import { createMonadEngine } from '../chains/monad/index.ts';
import { createSeiEngine } from '../chains/sei/index.ts';
import { createSolanaEngine } from '../chains/solana/index.ts';
import { createTempoEngine } from '../chains/tempo/index.ts';
import type { ChainAccent, LiveChainId, ProtocolEngine } from './protocol.ts';

export type ProtocolChainId = Exclude<LiveChainId, 'ethereum-glamsterdam'>;

export interface LiveChainEntry {
  readonly id: LiveChainId;
  readonly name: string;
  readonly ticker: string;
  readonly forkName: string;
  readonly specButtonLabel: string;
  readonly mascotName: string;
  readonly cadenceLabel: string;
  readonly clientRef: string;
  readonly clientUrl: string;
  readonly accent: ChainAccent;
  readonly hash: string;
  readonly tagline: string;
}

export const LIVE_CHAIN_BY_ID: Readonly<Record<LiveChainId, LiveChainEntry>> = {
  'ethereum-glamsterdam': {
    id: 'ethereum-glamsterdam',
    name: 'Ethereum',
    ticker: 'ETH',
    forkName: 'Glamsterdam',
    specButtonLabel: 'GLOAS SPEC',
    mascotName: 'Polar Bear',
    cadenceLabel: '12.0s slot',
    clientRef: 'sigp/lighthouse@88a18db',
    clientUrl: 'https://github.com/sigp/lighthouse/tree/88a18dbf23e081c1a3d61beeafd20e4cedb5f7ae',
    accent: {
      primaryLight: '#4C7CF0',
      primaryDark: '#86B3FF',
      softLight: '#DCE7FE',
      softDark: '#283E6B',
    },
    hash: 'ethereum',
    tagline: 'Enshrined Proposer-Builder Separation (ePBS), 512-validator PTC, and PeerDAS.',
  },
  'monad-bft': {
    id: 'monad-bft',
    name: 'Monad',
    ticker: 'MON',
    forkName: 'MonadBFT',
    specButtonLabel: 'MONAD SPEC',
    mascotName: 'Molandak',
    cadenceLabel: '300ms round',
    clientRef: 'category-labs/monad-bft@d008766',
    clientUrl: 'https://github.com/category-labs/monad-bft/tree/d008766007e5e8e5560ccad9e1831ad2b8ce369c',
    accent: {
      primaryLight: '#8566E6',
      primaryDark: '#C4A8FF',
      softLight: '#ECE5FE',
      softDark: '#2E264F',
    },
    hash: 'monad',
    tagline: 'Pipelined 2-chain HotStuff with No-Endorsement Certificates, RaptorCast, and deferred execution.',
  },
  'solana-alpenglow': {
    id: 'solana-alpenglow',
    name: 'Solana',
    ticker: 'SOL',
    forkName: 'Alpenglow',
    specButtonLabel: 'ALPENGLOW SPEC',
    mascotName: 'Shiba Pup',
    cadenceLabel: '400ms slot',
    clientRef: 'anza-xyz/agave@b9b952e',
    clientUrl: 'https://github.com/anza-xyz/agave/tree/b9b952e8cff664772328ca22ba00a6b5d4c71316',
    accent: {
      primaryLight: '#36B398',
      primaryDark: '#74DFC4',
      softLight: '#DCF6EF',
      softDark: '#1C3F3A',
    },
    hash: 'solana',
    tagline: 'Votor 80% fast / 60% conservative dual-path finality over Rotor erasure-coded shred relays.',
  },
  'bsc-parlia': {
    id: 'bsc-parlia',
    name: 'BSC',
    ticker: 'BSC',
    forkName: 'Fermi Parlia',
    specButtonLabel: 'PARLIA SPEC',
    mascotName: 'BNB Bunny',
    cadenceLabel: '450ms block',
    clientRef: 'bnb-chain/bsc@64c544e',
    clientUrl: 'https://github.com/bnb-chain/bsc/tree/64c544ee39151a0cee0130b13ec6a76d2102c711',
    accent: {
      primaryLight: '#CFA027',
      primaryDark: '#F5D678',
      softLight: '#FCF4D6',
      softDark: '#423819',
    },
    hash: 'bsc',
    tagline: '21-validator PoSA Cabinet with BEP-590 BLS fast finality and 16-block Fermi turns.',
  },
  'tempo-simplex': {
    id: 'tempo-simplex',
    name: 'Tempo',
    ticker: 'TMP',
    forkName: 'Simplex BFT',
    specButtonLabel: 'SIMPLEX SPEC',
    mascotName: 'Coral Finch',
    cadenceLabel: '550ms view',
    clientRef: 'tempoxyz/tempo@8c65c26',
    clientUrl: 'https://github.com/tempoxyz/tempo/tree/8c65c26ff1d81f644c64e25d5dfcb42359ad030b',
    accent: {
      primaryLight: '#DE7368',
      primaryDark: '#F7A69C',
      softLight: '#FDE8E5',
      softDark: '#472524',
    },
    hash: 'tempo',
    tagline: 'Commonware Simplex 3-hop single-slot finality with BLS12-381 VRF leaders and TIP-20 lanes.',
  },
  'hyperliquid-bft': {
    id: 'hyperliquid-bft',
    name: 'Hyperliquid',
    ticker: 'HYPE',
    forkName: 'HyperBFT',
    specButtonLabel: 'HYPERBFT SPEC',
    mascotName: 'Purr Cat',
    cadenceLabel: '~54ms round',
    clientRef: 'hl-node (5f658a69) + docs',
    clientUrl: 'https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/hyperbft',
    accent: {
      primaryLight: '#2FA89B',
      primaryDark: '#7AE6D8',
      softLight: '#DCF5F1',
      softDark: '#173A38',
    },
    hash: 'hyperliquid',
    tagline: 'Optimistically responsive 2-chain HotStuff powering unified HyperCore CLOB and dual HyperEVM blocks.',
  },
  'sei-giga': {
    id: 'sei-giga',
    name: 'Sei',
    ticker: 'SEI',
    forkName: 'Giga Autobahn',
    specButtonLabel: 'AUTOBAHN SPEC',
    mascotName: 'Red Panda',
    cadenceLabel: '~250ms cut',
    clientRef: 'sei-protocol/sei-chain@99c7be7',
    clientUrl: 'https://github.com/sei-protocol/sei-chain/tree/99c7be78e6b6e1f240c93ee4dfdc5c6e611e08ae',
    accent: {
      primaryLight: '#D8647A',
      primaryDark: '#F59BAA',
      softLight: '#FCE6EB',
      softDark: '#47212A',
    },
    hash: 'sei',
    tagline: 'Autobahn multi-lane DAG dissemination with async BFT cuts, PoA certificates, and parallel Giga EVM.',
  },
};

export const LIVE_CHAIN_ORDER: readonly LiveChainId[] = [
  'ethereum-glamsterdam',
  'monad-bft',
  'solana-alpenglow',
  'bsc-parlia',
  'tempo-simplex',
  'hyperliquid-bft',
  'sei-giga',
] as const;

export const LIVE_CHAINS: readonly LiveChainEntry[] = LIVE_CHAIN_ORDER.map(
  (chainId) => LIVE_CHAIN_BY_ID[chainId],
);

const HASH_TO_CHAIN_ID = new Map<string, LiveChainId>();
for (const entry of LIVE_CHAINS) {
  HASH_TO_CHAIN_ID.set(entry.hash, entry.id);
  HASH_TO_CHAIN_ID.set(entry.id, entry.id);
  HASH_TO_CHAIN_ID.set(entry.ticker.toLowerCase(), entry.id);
}

export function getLiveChainEntry(chainId: LiveChainId): LiveChainEntry {
  return LIVE_CHAIN_BY_ID[chainId];
}

export function isProtocolChainId(chainId: LiveChainId): chainId is ProtocolChainId {
  return chainId !== 'ethereum-glamsterdam';
}

export function createProtocolEngine(chainId: ProtocolChainId): ProtocolEngine {
  switch (chainId) {
    case 'monad-bft':
      return createMonadEngine();
    case 'solana-alpenglow':
      return createSolanaEngine();
    case 'bsc-parlia':
      return createBscEngine();
    case 'tempo-simplex':
      return createTempoEngine();
    case 'hyperliquid-bft':
      return createHyperliquidEngine();
    case 'sei-giga':
      return createSeiEngine();
    default: {
      const _exhaustive: never = chainId;
      return _exhaustive;
    }
  }
}

export function resolveChainFromHash(hash: string): LiveChainId {
  const normalized = hash.trim().replace(/^#\/?/, '').toLowerCase();
  if (normalized.length === 0) {
    return 'ethereum-glamsterdam';
  }
  return HASH_TO_CHAIN_ID.get(normalized) ?? 'ethereum-glamsterdam';
}

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/nodnod-wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="public/nodnod-wordmark.svg" />
    <img alt="nodnod" src="public/nodnod-wordmark.svg" height="44" />
  </picture>
</p>

`nodnod` is an interactive multi-chain consensus visualizer built with Vite, strict TypeScript, HTML5 Canvas2D, and procedural Web Audio. Each chain runs a pure TypeScript consensus simulation grounded in its consensus client source code or primary specification, paired with a layout matching how that protocol moves blocks and votes.

## Supported chains

| Chain | Upgrade / Protocol | Layout archetype | Mascot | Reference source |
|---|---|---|---|---|
| Ethereum | Glamsterdam (`ForkName::Gloas`) | Split-slot ePBS meadow + 4-quarter spine | Polar Bear (EIP-8066) | `sigp/lighthouse` `unstable` @ `88a18dbf` |
| Monad | MonadBFT (`V_0_12_0`) | Validator hub ring + 2-chain & async execution conveyor | Molandak Hedgehog | `category-labs/monad-bft` `master` @ `d0087660` |
| Solana | Alpenglow (Votor + Rotor) | Rotor shred fan-out + 3 horizontal voting race tracks | Shiba Pup | `anza-xyz/agave` @ `b9b952e8`, `SIMD-0326` @ `1974773f` |
| BSC | Fermi Parlia + BEP-126 / BEP-590 | 21-validator rotating turn wheel + overhead BLS arches | Golden BNB Bunny | `bnb-chain/bsc` `master` @ `64c544ee` |
| Tempo | Simplex BFT + TIP-20 lanes | Validator hub ring + Simplex safety wall + DKG strip | Coral Finch (custom avatar) | `tempoxyz/tempo` @ `8c65c26f`, `commonwarexyz/monorepo` @ `cf2677cd` |
| Hyperliquid | HyperBFT (HotStuff-2) | Optimistic-responsiveness ring + dual HyperEVM conveyor | Purr Cat | `hl-node` (`5f658a69`) binary observations + official Hyperliquid docs |
| Sei | Sei Giga (Autobahn BFT) | 4 parallel horizontal data lanes + vertical cut scanner | Red Panda | `sei-protocol/sei-chain` @ `99c7be78`, `arXiv:2505.14914` |

Note on Hyperliquid. Because `hl-node` ships as signed closed-source binaries, consensus timing values (`54ms` derived average round, illustrative RTT and timeout ceilings) are labeled as derived or illustrative inside the app's spec and guide drawers.

## Run locally

Prerequisites. Node.js 22+ and npm.

```bash
npm install
npm run dev
```

Open `http://localhost:5173/`.

## Controls

- Switch chains with the top chain bar, keys `1` through `7`, or URL hashes (`#ethereum`, `#monad`, `#solana`, `#bsc`, `#tempo`, `#hyperliquid`, `#sei`).
- Pause or resume with the top-bar `PAUSE` / `RESUME` button, the inline `Pause` button inside the phase banner, or `P`.
- Step one consensus phase at a time with `‹` / `STEP ›`, the inline `Next Step ›` button, or `[` and `]`.
- Open the per-chain visual walkthrough with `? HOW IT WORKS` or `G`.
- Click any validator, meter, fork-choice node, or block on the canvas to open its inspector drawer with protocol fields and source links.
- Move the mascot keeper with `A` and `D`, hop with `Space`, and nod with `E`.

## Verification

```bash
npm run typecheck
npm test
npm run build
```

All 7 consensus engines have deterministic Vitest suites under `tests/` (`128` tests across 8 files).

## Credits

Visual direction, hand-inked Canvas2D craft, Bayer dithering, and procedural Web Audio design are inspired by [mempool.fm](https://mempool.fm) ([tensorfish/mempool.fm](https://github.com/tensorfish/mempool.fm)).

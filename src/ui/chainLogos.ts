import type { LiveChainId } from '../core/protocol.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface ChainLogoPath {
  readonly d: string;
  readonly fillOpacity?: number;
  readonly fillRule?: 'evenodd' | 'nonzero';
}

export const CHAIN_LOGO_PATHS: Readonly<Record<LiveChainId, readonly ChainLogoPath[]>> = {
  'ethereum-glamsterdam': [
    { d: 'M12 1.8L5.6 12.1L12 15.6Z', fillOpacity: 0.78 },
    { d: 'M12 1.8L18.4 12.1L12 15.6Z' },
    { d: 'M12 17.1L5.6 13.5L12 22.2Z', fillOpacity: 0.78 },
    { d: 'M12 17.1L18.4 13.5L12 22.2Z' },
  ],
  'monad-bft': [
    {
      d: 'M12 2C9.1 2 2 9.1 2 12C2 14.9 9.1 22 12 22C14.9 22 22 14.9 22 12C22 9.1 14.9 2 12 2ZM12 6.8C13.5 6.8 17.2 10.5 17.2 12C17.2 13.5 13.5 17.2 12 17.2C10.5 17.2 6.8 13.5 6.8 12C6.8 10.5 10.5 6.8 12 6.8Z',
      fillRule: 'evenodd',
    },
  ],
  'solana-alpenglow': [
    { d: 'M5.5 4.5L21 4.5L18.5 8L3 8Z' },
    { d: 'M3 10.25L18.5 10.25L21 13.75L5.5 13.75Z', fillOpacity: 0.86 },
    { d: 'M5.5 16L21 16L18.5 19.5L3 19.5Z' },
  ],
  'bsc-parlia': [
    { d: 'M12 2.2L17.6 7.8L15.4 10L12 6.6L8.6 10L6.4 7.8Z' },
    { d: 'M12 21.8L6.4 16.2L8.6 14L12 17.4L15.4 14L17.6 16.2Z' },
    { d: 'M4.5 9.8L6.7 12L4.5 14.2L2.3 12Z' },
    { d: 'M19.5 9.8L21.7 12L19.5 14.2L17.3 12Z' },
    { d: 'M12 9.5L14.5 12L12 14.5L9.5 12Z' },
  ],
  'tempo-simplex': [
    { d: 'M4.5 4.8L21 4.8L19.5 8.6L3 8.6Z' },
    { d: 'M10.5 10.4L14.5 10.4L10.8 19.6L6.8 19.6Z' },
    { d: 'M16.2 10.4L19.4 10.4L17.6 14.8L14.4 14.8Z', fillOpacity: 0.78 },
  ],
  'hyperliquid-bft': [
    {
      d: 'M12 10.4C10.2 10.4 9 6.2 6.2 6.2C3.6 6.2 2 8.8 2 12C2 15.2 3.6 17.8 6.2 17.8C9 17.8 10.2 13.6 12 13.6C13.8 13.6 15 18.2 17.8 18.2C20.4 18.2 22 15.4 22 12C22 8.6 20.4 5.8 17.8 5.8C15 5.8 13.8 10.4 12 10.4Z',
    },
  ],
  'sei-giga': [
    {
      d: 'M19.8 7.5C18 4.4 14.8 2.6 11.2 2.8C6.4 3.1 2.8 7 2.8 11.8C2.8 12.6 2.9 13.4 3.1 14.1C4.6 10.6 7.8 8.3 11.8 8.3C14.7 8.3 17.1 9.4 19.8 7.5Z',
    },
    {
      d: 'M4.2 16.5C6 19.6 9.2 21.4 12.8 21.2C17.6 20.9 21.2 17 21.2 12.2C21.2 11.4 21.1 10.6 20.9 9.9C19.4 13.4 16.2 15.7 12.2 15.7C9.3 15.7 6.9 14.6 4.2 16.5Z',
    },
    {
      d: 'M8.2 12C9.5 10.6 11 10.4 12.6 10.9C14 11.3 15 11.3 15.8 10.6C15.1 12.4 13.6 13.4 11.6 13.2C10.2 13 9.1 12.7 8.2 12Z',
      fillOpacity: 0.84,
    },
  ],
};

export function createChainLogoSvg(chainId: LiveChainId, size = 14): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'chain-logo');

  for (const spec of CHAIN_LOGO_PATHS[chainId]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', spec.d);
    path.setAttribute('fill', 'currentColor');
    if (spec.fillOpacity !== undefined) {
      path.setAttribute('fill-opacity', String(spec.fillOpacity));
    }
    if (spec.fillRule !== undefined) {
      path.setAttribute('fill-rule', spec.fillRule);
    }
    svg.appendChild(path);
  }

  return svg;
}

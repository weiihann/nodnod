import type { BuilderColorKey } from '../chains/ethereum-glamsterdam/constants.ts';
import type { SlotOutcomeBadge } from '../chains/ethereum-glamsterdam/engine.ts';

export type ThemeId = 'eth-sky' | 'aurora' | 'cloud-blush' | 'fjord-mint';

export type WashBlendMode = 'multiply' | 'source-over';

export interface ThemePalette {
  readonly id: ThemeId;
  readonly name: string;
  readonly subtitle: string;
  readonly swatch: readonly [string, string, string];
  readonly bg: string;
  readonly bgWarm: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly ink: string;
  readonly inkSoft: string;
  readonly inkMuted: string;
  readonly ochre: string;
  readonly tangerine: string;
  readonly gold: string;
  readonly taupe: string;
  readonly wing: string;
  readonly belly: string;
  readonly cobalt: string;
  readonly plum: string;
  readonly verdigris: string;
  readonly vermilion: string;
  readonly blockFill: string;
  readonly washBlend: WashBlendMode;
  readonly isDark: boolean;
  readonly builderColors: Readonly<Record<BuilderColorKey, string>>;
}

export const DEFAULT_THEME_ID: ThemeId = 'eth-sky';

export const THEME_ORDER: readonly ThemeId[] = [
  'eth-sky',
  'aurora',
  'cloud-blush',
  'fjord-mint',
] as const;

export const THEMES: Readonly<Record<ThemeId, ThemePalette>> = {
  'eth-sky': {
    id: 'eth-sky',
    name: 'Glacier Blue',
    subtitle: 'Pastel Ethereum',
    swatch: ['#ECF3FC', '#5B87F5', '#62C8A5'],
    bg: '#ECF3FC',
    bgWarm: '#E1ECFA',
    surface: '#F8FBFF',
    surfaceAlt: '#DCE8F7',
    ink: '#1F2B46',
    inkSoft: '#354566',
    inkMuted: '#63759B',
    ochre: '#F3CF72',
    tangerine: '#F29A8B',
    gold: '#F5D87F',
    taupe: '#9FB3D6',
    wing: '#D8E6F7',
    belly: '#FFFFFF',
    cobalt: '#5B87F5',
    plum: '#A98EF0',
    verdigris: '#62C8A5',
    vermilion: '#EE7E89',
    blockFill: '#D4E4FC',
    washBlend: 'multiply',
    isDark: false,
    builderColors: {
      coral: '#F29A8B',
      amber: '#F3CF72',
      mint: '#62C8A5',
      slate: '#6B96F7',
    },
  },
  aurora: {
    id: 'aurora',
    name: 'Aurora Dusk',
    subtitle: 'Twilight Pastel',
    swatch: ['#131C31', '#86B3FF', '#C9A8FF'],
    bg: '#131C31',
    bgWarm: '#192542',
    surface: '#1D2B4B',
    surfaceAlt: '#263861',
    ink: '#EDF4FF',
    inkSoft: '#CFDDF5',
    inkMuted: '#8FA6CE',
    ochre: '#F7DB8A',
    tangerine: '#F7A69E',
    gold: '#F8E096',
    taupe: '#7A90B8',
    wing: '#B9CEEE',
    belly: '#F6FAFF',
    cobalt: '#86B3FF',
    plum: '#C9A8FF',
    verdigris: '#7CE0BE',
    vermilion: '#F593A0',
    blockFill: '#293F6E',
    washBlend: 'source-over',
    isDark: true,
    builderColors: {
      coral: '#F7A69E',
      amber: '#F7DB8A',
      mint: '#7CE0BE',
      slate: '#86B3FF',
    },
  },
  'cloud-blush': {
    id: 'cloud-blush',
    name: 'Cloud Pastel',
    subtitle: 'Lavender Mist',
    swatch: ['#F2EFFB', '#678EF5', '#F4A2B2'],
    bg: '#F2EFFB',
    bgWarm: '#E9E4F7',
    surface: '#FAF8FF',
    surfaceAlt: '#E2DCF5',
    ink: '#252542',
    inkSoft: '#3D3D61',
    inkMuted: '#6E6D94',
    ochre: '#F5D684',
    tangerine: '#F4A2B2',
    gold: '#F7DC91',
    taupe: '#A8A2C8',
    wing: '#DFDCF2',
    belly: '#FFFFFF',
    cobalt: '#678EF5',
    plum: '#B494F2',
    verdigris: '#75CFBA',
    vermilion: '#EB859A',
    blockFill: '#DCE4FC',
    washBlend: 'multiply',
    isDark: false,
    builderColors: {
      coral: '#F4A2B2',
      amber: '#F5D684',
      mint: '#75CFBA',
      slate: '#678EF5',
    },
  },
  'fjord-mint': {
    id: 'fjord-mint',
    name: 'Mint Fjord',
    subtitle: 'Seafoam Glacier',
    swatch: ['#EBF6F5', '#5A94ED', '#5FC7A8'],
    bg: '#EBF6F5',
    bgWarm: '#DFF0EE',
    surface: '#F6FCFB',
    surfaceAlt: '#D6EAE7',
    ink: '#1B313B',
    inkSoft: '#314E5C',
    inkMuted: '#5D7E8C',
    ochre: '#F2D27E',
    tangerine: '#F2A68C',
    gold: '#F5DA8A',
    taupe: '#93B6BE',
    wing: '#D3EAEB',
    belly: '#FFFFFF',
    cobalt: '#5A94ED',
    plum: '#A39BF2',
    verdigris: '#5FC7A8',
    vermilion: '#EC8488',
    blockFill: '#D4E9FA',
    washBlend: 'multiply',
    isDark: false,
    builderColors: {
      coral: '#F2A68C',
      amber: '#F2D27E',
      mint: '#5FC7A8',
      slate: '#5A94ED',
    },
  },
} as const;

export const THEME_LIST: readonly ThemePalette[] = THEME_ORDER.map(
  (id) => THEMES[id],
);

export function isThemeId(value: unknown): value is ThemeId {
  return (
    value === 'eth-sky' ||
    value === 'aurora' ||
    value === 'cloud-blush' ||
    value === 'fjord-mint'
  );
}

export function getTheme(id: ThemeId): ThemePalette {
  return THEMES[id];
}

export function getBuilderColor(
  theme: ThemePalette,
  colorKey: BuilderColorKey,
): string {
  return theme.builderColors[colorKey];
}

export function getOutcomeColor(
  theme: ThemePalette,
  outcome: SlotOutcomeBadge,
): string {
  switch (outcome) {
    case 'FULL':
      return theme.verdigris;
    case 'EMPTY':
      return theme.vermilion;
    case 'MISSED':
      return theme.taupe;
    case 'REORGED':
      return theme.tangerine;
    case 'PENDING':
      return theme.ochre;
    default: {
      const _exhaustive: never = outcome;
      return _exhaustive;
    }
  }
}

function parseHexRgb(
  hex: string,
): { readonly r: number; readonly g: number; readonly b: number } | null {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length === 3) {
    const r = Number.parseInt(`${clean[0]}${clean[0]}`, 16);
    const g = Number.parseInt(`${clean[1]}${clean[1]}`, 16);
    const b = Number.parseInt(`${clean[2]}${clean[2]}`, 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  return null;
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number | null {
  const rgb = parseHexRgb(hex);
  if (rgb === null) {
    return null;
  }
  return (
    0.2126 * srgbToLinear(rgb.r) +
    0.7152 * srgbToLinear(rgb.g) +
    0.0722 * srgbToLinear(rgb.b)
  );
}

function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function contrastInkFor(bgHex: string, theme: ThemePalette): string {
  const bgLum = relativeLuminance(bgHex);
  const darkInk = theme.isDark ? theme.bg : theme.ink;
  const lightInk = theme.isDark ? theme.ink : theme.surface;
  if (bgLum === null) {
    return darkInk;
  }
  const darkLum = relativeLuminance(darkInk) ?? 0.02;
  const lightLum = relativeLuminance(lightInk) ?? 0.96;
  return contrastRatio(bgLum, darkLum) >= contrastRatio(bgLum, lightLum)
    ? darkInk
    : lightInk;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const rgb = parseHexRgb(hex);
  if (rgb !== null) {
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${clamped})`;
  }
  return hex;
}

export function applyThemeCssVars(
  theme: ThemePalette,
  target?: HTMLElement,
): void {
  const element =
    target ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (element === null) {
    return;
  }
  element.dataset['theme'] = theme.id;
}

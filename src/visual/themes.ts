import type { BuilderColorKey } from '../chains/ethereum-glamsterdam/constants.ts';
import type { SlotOutcomeBadge } from '../chains/ethereum-glamsterdam/engine.ts';

export type ThemeId = 'eth-sky';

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

export const SKY_THEME: ThemePalette = {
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
};

export const THEMES: Readonly<Record<ThemeId, ThemePalette>> = {
  'eth-sky': SKY_THEME,
} as const;

export function getTheme(id: ThemeId = DEFAULT_THEME_ID): ThemePalette {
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

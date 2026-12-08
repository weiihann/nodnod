import type { BuilderColorKey } from '../chains/ethereum-glamsterdam/constants.ts';
import type { SlotOutcomeBadge } from '../chains/ethereum-glamsterdam/engine.ts';

export type ThemeId = 'paper' | 'blueprint' | 'matcha' | 'plum';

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

export const DEFAULT_THEME_ID: ThemeId = 'paper';

export const THEME_ORDER: readonly ThemeId[] = [
  'paper',
  'blueprint',
  'matcha',
  'plum',
] as const;

export const THEMES: Readonly<Record<ThemeId, ThemePalette>> = {
  paper: {
    id: 'paper',
    name: 'Cotton Paper',
    subtitle: 'Archival Rag',
    swatch: ['#F3EEE0', '#DE6E27', '#1A549E'],
    bg: '#F3EEE0',
    bgWarm: '#EFE8D5',
    surface: '#F7F3E8',
    surfaceAlt: '#EAE2CE',
    ink: '#1C1B1A',
    inkSoft: '#2E2A27',
    inkMuted: '#6A5F56',
    ochre: '#E4BC30',
    tangerine: '#DE6E27',
    gold: '#E2BA1E',
    taupe: '#8E756B',
    wing: '#5B4942',
    belly: '#F7F3E8',
    cobalt: '#1A549E',
    plum: '#3E1C36',
    verdigris: '#2B7A5B',
    vermilion: '#C8402C',
    blockFill: '#221E1C',
    washBlend: 'multiply',
    isDark: false,
    builderColors: {
      coral: '#DE6E27',
      amber: '#E4BC30',
      mint: '#2B7A5B',
      slate: '#1A549E',
    },
  },
  blueprint: {
    id: 'blueprint',
    name: 'Cyanotype',
    subtitle: 'Drafting Table',
    swatch: ['#0E213A', '#44B6E8', '#E8C44A'],
    bg: '#0E213A',
    bgWarm: '#132B4A',
    surface: '#152F52',
    surfaceAlt: '#1B3A63',
    ink: '#F3EDE0',
    inkSoft: '#D8D2C5',
    inkMuted: '#8DA7C4',
    ochre: '#E8C44A',
    tangerine: '#F0784B',
    gold: '#F0CE59',
    taupe: '#8B9EB5',
    wing: '#3C6188',
    belly: '#E8F0FA',
    cobalt: '#44B6E8',
    plum: '#D47AA8',
    verdigris: '#4BD6A4',
    vermilion: '#F25F5C',
    blockFill: '#1E3E66',
    washBlend: 'source-over',
    isDark: true,
    builderColors: {
      coral: '#F0784B',
      amber: '#E8C44A',
      mint: '#4BD6A4',
      slate: '#44B6E8',
    },
  },
  matcha: {
    id: 'matcha',
    name: 'Kyoto Washi',
    subtitle: 'Botanical Ink',
    swatch: ['#E9EFE2', '#247252', '#D9532F'],
    bg: '#E9EFE2',
    bgWarm: '#E1E9D8',
    surface: '#F2F6EC',
    surfaceAlt: '#DCE5D2',
    ink: '#16241B',
    inkSoft: '#2A3B30',
    inkMuted: '#5D7064',
    ochre: '#C9A42C',
    tangerine: '#D9532F',
    gold: '#D3AE32',
    taupe: '#7E8C7D',
    wing: '#465B4C',
    belly: '#F5F8F0',
    cobalt: '#25537A',
    plum: '#5B2B49',
    verdigris: '#247252',
    vermilion: '#C73E26',
    blockFill: '#223127',
    washBlend: 'multiply',
    isDark: false,
    builderColors: {
      coral: '#D9532F',
      amber: '#C9A42C',
      mint: '#247252',
      slate: '#25537A',
    },
  },
  plum: {
    id: 'plum',
    name: 'Velvet Gold',
    subtitle: 'Nocturne Folio',
    swatch: ['#1B1222', '#C780D8', '#E8C04A'],
    bg: '#1B1222',
    bgWarm: '#23172D',
    surface: '#281B33',
    surfaceAlt: '#322240',
    ink: '#F5ECD7',
    inkSoft: '#DDD1B8',
    inkMuted: '#A493B2',
    ochre: '#E8C04A',
    tangerine: '#E86F68',
    gold: '#ECC95E',
    taupe: '#8E799F',
    wing: '#58416C',
    belly: '#F5ECD7',
    cobalt: '#7AA6E8',
    plum: '#C780D8',
    verdigris: '#5EC4A0',
    vermilion: '#F0645E',
    blockFill: '#362445',
    washBlend: 'source-over',
    isDark: true,
    builderColors: {
      coral: '#E86F68',
      amber: '#E8C04A',
      mint: '#5EC4A0',
      slate: '#7AA6E8',
    },
  },
} as const;

export const THEME_LIST: readonly ThemePalette[] = THEME_ORDER.map(
  (id) => THEMES[id],
);

export function isThemeId(value: unknown): value is ThemeId {
  return (
    value === 'paper' ||
    value === 'blueprint' ||
    value === 'matcha' ||
    value === 'plum'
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

export function hexToRgba(hex: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length === 3) {
    const r = Number.parseInt(`${clean[0]}${clean[0]}`, 16);
    const g = Number.parseInt(`${clean[1]}${clean[1]}`, 16);
    const b = Number.parseInt(`${clean[2]}${clean[2]}`, 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${clamped})`;
    }
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${clamped})`;
    }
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
  const style = element.style;
  style.setProperty('--nn-bg', theme.bg);
  style.setProperty('--nn-bg-warm', theme.bgWarm);
  style.setProperty('--nn-surface', theme.surface);
  style.setProperty('--nn-surface-alt', theme.surfaceAlt);
  style.setProperty('--nn-ink', theme.ink);
  style.setProperty('--nn-ink-soft', theme.inkSoft);
  style.setProperty('--nn-ink-muted', theme.inkMuted);
  style.setProperty('--nn-ochre', theme.ochre);
  style.setProperty('--nn-tangerine', theme.tangerine);
  style.setProperty('--nn-gold', theme.gold);
  style.setProperty('--nn-taupe', theme.taupe);
  style.setProperty('--nn-wing', theme.wing);
  style.setProperty('--nn-belly', theme.belly);
  style.setProperty('--nn-cobalt', theme.cobalt);
  style.setProperty('--nn-plum', theme.plum);
  style.setProperty('--nn-verdigris', theme.verdigris);
  style.setProperty('--nn-vermilion', theme.vermilion);
  style.setProperty('--nn-block-fill', theme.blockFill);
}

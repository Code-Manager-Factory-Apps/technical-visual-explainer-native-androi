import type { PageOrientation } from '../contracts/project';

export interface AccentPreset {
  readonly id: string;
  readonly name: string;
  readonly hex: string;
  readonly contrastInk: string;
  readonly softBg: string;
  readonly borderHex: string;
  readonly patternLabel: string;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  {
    id: 'spruce',
    name: 'Deep Spruce',
    hex: '#235347',
    contrastInk: '#ffffff',
    softBg: '#e8f1ee',
    borderHex: '#183b32',
    patternLabel: 'Solid',
  },
  {
    id: 'cobalt',
    name: 'Cobalt Ink',
    hex: '#1e40af',
    contrastInk: '#ffffff',
    softBg: '#e8eefc',
    borderHex: '#162f82',
    patternLabel: 'Double',
  },
  {
    id: 'terracotta',
    name: 'Rust Terracotta',
    hex: '#a83c1c',
    contrastInk: '#ffffff',
    softBg: '#fbece7',
    borderHex: '#7d2a12',
    patternLabel: 'Dashed',
  },
  {
    id: 'plum',
    name: 'Plum Slate',
    hex: '#662858',
    contrastInk: '#ffffff',
    softBg: '#f6ebf3',
    borderHex: '#4b1c40',
    patternLabel: 'Dotted',
  },
  {
    id: 'brass',
    name: 'Charcoal Brass',
    hex: '#4f4634',
    contrastInk: '#ffffff',
    softBg: '#f2efe8',
    borderHex: '#352f22',
    patternLabel: 'Thick',
  },
];

export const DEFAULT_ACCENT_HEX = ACCENT_PRESETS[0].hex;

export function findAccentPreset(hexOrId: string): AccentPreset {
  return (
    ACCENT_PRESETS.find((preset) => preset.hex.toLowerCase() === hexOrId.toLowerCase() || preset.id === hexOrId) ??
    ACCENT_PRESETS[0]
  );
}

export const THEME_COLORS = {
  paperWhite: '#ffffff',
  deskBg: '#f6f4ef',
  panelBg: '#fcfbf8',
  inkPrimary: '#1b2123',
  inkSecondary: '#4a5452',
  inkMuted: '#68716d',
  borderSubtle: '#d5d9d2',
  borderStrong: '#8e968d',
  warningInk: '#7c3200',
  warningBg: '#fff3e0',
  warningBorder: '#b85c00',
  dangerInk: '#931818',
  dangerBg: '#fdecec',
  dangerBorder: '#c53030',
} as const;

export const PAGE_DIMENSIONS_PT = {
  A4: { width: 595.28, height: 841.89 },
  Letter: { width: 612, height: 792 },
} as const;

export function getPageDimensions(
  pageSize: 'A4' | 'Letter',
  orientation: PageOrientation,
): { readonly width: number; readonly height: number } {
  const base = PAGE_DIMENSIONS_PT[pageSize];
  return orientation === 'portrait'
    ? { width: base.width, height: base.height }
    : { width: base.height, height: base.width };
}

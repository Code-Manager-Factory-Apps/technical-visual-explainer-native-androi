export interface AccentPalette {
  readonly id: string;
  readonly label: string;
  readonly accent: string;
  readonly accentInk: string;
  readonly accentSoft: string;
  readonly warning: string;
  readonly warningInk: string;
  readonly paper: string;
  readonly surface: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly border: string;
}

export const PAPER_BASE = {
  paper: '#f6f4ef',
  surface: '#ffffff',
  ink: '#202729',
  inkMuted: '#4b5553',
  border: '#bdc5bd',
  warning: '#d59b52',
  warningInk: '#202729',
} as const;

export const ACCENT_PALETTES: readonly AccentPalette[] = [
  {
    id: 'pine',
    label: 'Pine Teal',
    accent: '#315f54',
    accentInk: '#ffffff',
    accentSoft: '#e4ece9',
    ...PAPER_BASE,
  },
  {
    id: 'cobalt',
    label: 'Blueprint Blue',
    accent: '#1f4e79',
    accentInk: '#ffffff',
    accentSoft: '#e3ecf5',
    ...PAPER_BASE,
  },
  {
    id: 'ochre',
    label: 'Warm Copper',
    accent: '#9a4f1b',
    accentInk: '#ffffff',
    accentSoft: '#f6e9df',
    ...PAPER_BASE,
  },
  {
    id: 'slate',
    label: 'Charcoal Slate',
    accent: '#2e3a3d',
    accentInk: '#ffffff',
    accentSoft: '#e5e9ea',
    ...PAPER_BASE,
  },
] as const;

export function resolvePalette(accentOrId?: string): AccentPalette {
  if (!accentOrId) return ACCENT_PALETTES[0];
  const byId = ACCENT_PALETTES.find((p) => p.id === accentOrId || p.accent.toLowerCase() === accentOrId.toLowerCase());
  if (byId) return byId;
  if (/^#[0-9a-fA-F]{6}$/.test(accentOrId)) {
    return {
      id: 'custom',
      label: 'Custom',
      accent: accentOrId,
      accentInk: '#ffffff',
      accentSoft: '#eef1ef',
      ...PAPER_BASE,
    };
  }
  return ACCENT_PALETTES[0];
}

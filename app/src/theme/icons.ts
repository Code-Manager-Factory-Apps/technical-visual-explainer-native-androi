export interface IconDefinition {
  readonly id: string;
  readonly label: string;
  readonly category: 'hardware' | 'action' | 'status' | 'structure';
  readonly paths: readonly string[];
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export const ORIGINAL_ICONS: readonly IconDefinition[] = [
  {
    id: 'step',
    label: 'Step circle',
    category: 'structure',
    paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M9 12h6', 'M12 9v6'],
  },
  {
    id: 'router',
    label: 'Router',
    category: 'hardware',
    paths: [
      'M4 14h16v5H4z',
      'M8 14V7',
      'M16 14V7',
      'M5.5 5.5a3.5 3.5 0 0 1 5 0',
      'M13.5 5.5a3.5 3.5 0 0 1 5 0',
      'M7.5 16.5h.01',
      'M11 16.5h.01',
    ],
  },
  {
    id: 'cable',
    label: 'Cable',
    category: 'hardware',
    paths: ['M7 4h4v5H7z', 'M9 9v5a4 4 0 0 0 8 0v-3', 'M15 7h4v4h-4z'],
  },
  {
    id: 'power',
    label: 'Power',
    category: 'hardware',
    paths: ['M12 3v8', 'M7.05 6.05a7 7 0 1 0 9.9 0'],
  },
  {
    id: 'wifi',
    label: 'Wireless',
    category: 'hardware',
    paths: [
      'M3 9a13 13 0 0 1 18 0',
      'M6.5 12.5a8 8 0 0 1 11 0',
      'M10 16a3 3 0 0 1 4 0',
      'M12 19.5h.01',
    ],
  },
  {
    id: 'warning',
    label: 'Warning',
    category: 'status',
    paths: ['M12 3 2.5 20h19L12 3Z', 'M12 9.5v5', 'M12 17.5h.01'],
  },
  {
    id: 'check',
    label: 'Verified',
    category: 'status',
    paths: ['M20 6 9 17l-5-5'],
  },
  {
    id: 'info',
    label: 'Note',
    category: 'status',
    paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 11v6', 'M12 7.5h.01'],
  },
  {
    id: 'wrench',
    label: 'Tool',
    category: 'action',
    paths: ['M14.7 6.3a4 4 0 0 0-5.4 5.4l-5.6 5.6a1.5 1.5 0 0 0 2.1 2.1l5.6-5.6a4 4 0 0 0 5.4-5.4l-2.3 2.3-2.1-2.1 2.3-2.3Z'],
  },
  {
    id: 'clock',
    label: 'Timer',
    category: 'action',
    paths: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z', 'M12 8v4l3 2'],
  },
  {
    id: 'lock',
    label: 'Security',
    category: 'status',
    paths: ['M5 11h14v9H5z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  },
  {
    id: 'globe',
    label: 'Network',
    category: 'hardware',
    paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M3.5 12h17', 'M12 3a13 13 0 0 1 0 18', 'M12 3a13 13 0 0 0 0 18'],
  },
  {
    id: 'sliders',
    label: 'Settings',
    category: 'action',
    paths: ['M4 7h16', 'M4 12h16', 'M4 17h16', 'M9 5v4', 'M15 10v4', 'M11 15v4'],
  },
  {
    id: 'branch',
    label: 'Branch',
    category: 'structure',
    paths: ['M6 4v16', 'M6 9h7a4 4 0 0 1 4 4v7', 'M14 17l3 3 3-3'],
  },
  {
    id: 'document',
    label: 'Document',
    category: 'structure',
    paths: ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6', 'M9 16h6'],
  },
  {
    id: 'layers',
    label: 'Formats',
    category: 'structure',
    paths: ['M12 3 3 8l9 5 9-5-9-5Z', 'm3 12 9 5 9-5', 'm3 16 9 5 9-5'],
  },
];

export const DEFAULT_STEP_ICON_ID = 'step';

export function getIconDefinition(iconId: string | undefined): IconDefinition {
  return ORIGINAL_ICONS.find((icon) => icon.id === iconId) ?? ORIGINAL_ICONS[0];
}

export function createIconElement(
  iconId: string | undefined,
  options?: { readonly size?: number; readonly className?: string; readonly label?: string },
): SVGSVGElement {
  const def = getIconDefinition(iconId);
  const size = options?.size ?? 18;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if (options?.className) svg.setAttribute('class', options.className);
  if (options?.label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', options.label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  for (const d of def.paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

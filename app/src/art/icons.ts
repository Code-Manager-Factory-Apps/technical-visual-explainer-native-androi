export const SVG_NS = 'http://www.w3.org/2000/svg';

export type SvgPrimitive =
  | { readonly tag: 'path'; readonly d: string; readonly fill?: 'currentColor' | 'none' }
  | { readonly tag: 'circle'; readonly cx: number; readonly cy: number; readonly r: number; readonly fill?: 'currentColor' | 'none' }
  | { readonly tag: 'rect'; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rx?: number; readonly fill?: 'currentColor' | 'none' }
  | { readonly tag: 'line'; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }
  | { readonly tag: 'polygon'; readonly points: string; readonly fill?: 'currentColor' | 'none' };

export interface IconSymbol {
  readonly id: IconId;
  readonly label: string;
  readonly primitives: readonly SvgPrimitive[];
}

export type IconId =
  | 'step'
  | 'decision'
  | 'warning'
  | 'caution'
  | 'info'
  | 'measure'
  | 'term'
  | 'section'
  | 'router'
  | 'power'
  | 'network'
  | 'check'
  | 'arrow'
  | 'clock'
  | 'gear'
  | 'book'
  | 'list'
  | 'compare'
  | 'layers'
  | 'doc';

export const ICON_SYMBOLS: Readonly<Record<IconId, IconSymbol>> = {
  step: {
    id: 'step',
    label: 'Step',
    primitives: [
      { tag: 'rect', x: 3, y: 4, width: 18, height: 16, rx: 3 },
      { tag: 'line', x1: 8, y1: 9, x2: 16, y2: 9 },
      { tag: 'line', x1: 8, y1: 14, x2: 13, y2: 14 },
    ],
  },
  decision: {
    id: 'decision',
    label: 'Decision',
    primitives: [
      { tag: 'polygon', points: '12,2 22,12 12,22 2,12' },
      { tag: 'path', d: 'M9 12 H15 M12 9 V15' },
    ],
  },
  // Grayscale-distinct warning: triangle outline with exclamation mark
  warning: {
    id: 'warning',
    label: 'Warning',
    primitives: [
      { tag: 'path', d: 'M12 3 L21.5 20 H2.5 Z' },
      { tag: 'line', x1: 12, y1: 9, x2: 12, y2: 14 },
      { tag: 'circle', cx: 12, cy: 17.2, r: 0.9, fill: 'currentColor' },
    ],
  },
  // Grayscale-distinct caution: octagon outline with horizontal bar
  caution: {
    id: 'caution',
    label: 'Caution',
    primitives: [
      { tag: 'polygon', points: '8,2.5 16,2.5 21.5,8 21.5,16 16,21.5 8,21.5 2.5,16 2.5,8' },
      { tag: 'line', x1: 7.5, y1: 12, x2: 16.5, y2: 12 },
    ],
  },
  // Grayscale-distinct info: circle outline with dot and stem
  info: {
    id: 'info',
    label: 'Information',
    primitives: [
      { tag: 'circle', cx: 12, cy: 12, r: 9.5 },
      { tag: 'line', x1: 12, y1: 11, x2: 12, y2: 16.5 },
      { tag: 'circle', cx: 12, cy: 7.8, r: 0.9, fill: 'currentColor' },
    ],
  },
  measure: {
    id: 'measure',
    label: 'Measurement',
    primitives: [
      { tag: 'rect', x: 2.5, y: 7, width: 19, height: 10, rx: 2 },
      { tag: 'line', x1: 7, y1: 7, x2: 7, y2: 11.5 },
      { tag: 'line', x1: 12, y1: 7, x2: 12, y2: 13 },
      { tag: 'line', x1: 17, y1: 7, x2: 17, y2: 11.5 },
    ],
  },
  term: {
    id: 'term',
    label: 'Term and definition',
    primitives: [
      { tag: 'path', d: 'M5 4 H14 L20 10 L12 18 L5 11 Z' },
      { tag: 'circle', cx: 9.5, cy: 8.5, r: 1.2, fill: 'currentColor' },
    ],
  },
  section: {
    id: 'section',
    label: 'Section',
    primitives: [
      { tag: 'line', x1: 4, y1: 6, x2: 20, y2: 6 },
      { tag: 'rect', x: 4, y: 10, width: 16, height: 10, rx: 2 },
    ],
  },
  router: {
    id: 'router',
    label: 'Router',
    primitives: [
      { tag: 'rect', x: 3, y: 13, width: 18, height: 7, rx: 2 },
      { tag: 'line', x1: 7, y1: 13, x2: 7, y2: 6 },
      { tag: 'line', x1: 17, y1: 13, x2: 17, y2: 6 },
      { tag: 'path', d: 'M9.5 6.5 Q12 4 14.5 6.5' },
      { tag: 'circle', cx: 7.5, cy: 16.5, r: 0.9, fill: 'currentColor' },
      { tag: 'circle', cx: 11.5, cy: 16.5, r: 0.9, fill: 'currentColor' },
    ],
  },
  power: {
    id: 'power',
    label: 'Power',
    primitives: [
      { tag: 'path', d: 'M7.2 6.8 A7.5 7.5 0 1 0 16.8 6.8' },
      { tag: 'line', x1: 12, y1: 3.5, x2: 12, y2: 11.5 },
    ],
  },
  network: {
    id: 'network',
    label: 'Network',
    primitives: [
      { tag: 'circle', cx: 12, cy: 5, r: 2.5 },
      { tag: 'circle', cx: 5.5, cy: 18, r: 2.5 },
      { tag: 'circle', cx: 18.5, cy: 18, r: 2.5 },
      { tag: 'line', x1: 10.6, y1: 7.2, x2: 6.8, y2: 15.7 },
      { tag: 'line', x1: 13.4, y1: 7.2, x2: 17.2, y2: 15.7 },
      { tag: 'line', x1: 8, y1: 18, x2: 16, y2: 18 },
    ],
  },
  check: {
    id: 'check',
    label: 'Complete',
    primitives: [
      { tag: 'circle', cx: 12, cy: 12, r: 9.5 },
      { tag: 'path', d: 'M8 12.2 L10.8 15 L16.2 9.4' },
    ],
  },
  arrow: {
    id: 'arrow',
    label: 'Next',
    primitives: [
      { tag: 'line', x1: 4, y1: 12, x2: 19, y2: 12 },
      { tag: 'path', d: 'M14 7 L19.5 12 L14 17' },
    ],
  },
  clock: {
    id: 'clock',
    label: 'Duration',
    primitives: [
      { tag: 'circle', cx: 12, cy: 12, r: 9.5 },
      { tag: 'path', d: 'M12 7 V12.5 L15.8 14.5' },
    ],
  },
  gear: {
    id: 'gear',
    label: 'Settings',
    primitives: [
      { tag: 'circle', cx: 12, cy: 12, r: 3.5 },
      { tag: 'path', d: 'M12 3 V5.5 M12 18.5 V21 M3 12 H5.5 M18.5 12 H21 M5.6 5.6 L7.4 7.4 M16.6 16.6 L18.4 18.4 M18.4 5.6 L16.6 7.4 M7.4 16.6 L5.6 18.4' },
    ],
  },
  book: {
    id: 'book',
    label: 'Reference',
    primitives: [
      { tag: 'path', d: 'M3 5.5 C6 4.5 9.5 5 12 7 C14.5 5 18 4.5 21 5.5 V18.5 C18 17.5 14.5 18 12 19.5 C9.5 18 6 17.5 3 18.5 Z' },
      { tag: 'line', x1: 12, y1: 7, x2: 12, y2: 19.5 },
    ],
  },
  list: {
    id: 'list',
    label: 'List',
    primitives: [
      { tag: 'circle', cx: 5, cy: 7, r: 1, fill: 'currentColor' },
      { tag: 'circle', cx: 5, cy: 12, r: 1, fill: 'currentColor' },
      { tag: 'circle', cx: 5, cy: 17, r: 1, fill: 'currentColor' },
      { tag: 'line', x1: 9, y1: 7, x2: 20, y2: 7 },
      { tag: 'line', x1: 9, y1: 12, x2: 20, y2: 12 },
      { tag: 'line', x1: 9, y1: 17, x2: 20, y2: 17 },
    ],
  },
  compare: {
    id: 'compare',
    label: 'Comparison',
    primitives: [
      { tag: 'rect', x: 3, y: 4, width: 7.5, height: 16, rx: 1.5 },
      { tag: 'rect', x: 13.5, y: 4, width: 7.5, height: 16, rx: 1.5 },
    ],
  },
  layers: {
    id: 'layers',
    label: 'Layers',
    primitives: [
      { tag: 'polygon', points: '12,3 21,8 12,13 3,8' },
      { tag: 'path', d: 'M3 12.5 L12 17.5 L21 12.5' },
      { tag: 'path', d: 'M3 16.5 L12 21.5 L21 16.5' },
    ],
  },
  doc: {
    id: 'doc',
    label: 'Document',
    primitives: [
      { tag: 'path', d: 'M6 3 H14 L19 8 V20 A1 1 0 0 1 18 21 H6 A1 1 0 0 1 5 20 V4 A1 1 0 0 1 6 3 Z' },
      { tag: 'path', d: 'M14 3 V8 H19' },
      { tag: 'line', x1: 8.5, y1: 12, x2: 15.5, y2: 12 },
      { tag: 'line', x1: 8.5, y1: 16, x2: 13.5, y2: 16 },
    ],
  },
};

export function resolveIconSymbol(iconId: string): IconSymbol {
  if (iconId in ICON_SYMBOLS) {
    return ICON_SYMBOLS[iconId as IconId];
  }
  return ICON_SYMBOLS.doc;
}

/**
 * Append safe SVG child primitives into a parent SVG group/element without innerHTML.
 */
export function appendIconPrimitives(
  doc: Document,
  parent: SVGElement,
  iconId: string,
  color: string,
  strokeWidth = 2,
): IconSymbol {
  const symbol = resolveIconSymbol(iconId);
  parent.setAttribute('fill', 'none');
  parent.setAttribute('stroke', color);
  parent.setAttribute('stroke-width', String(strokeWidth));
  parent.setAttribute('stroke-linecap', 'round');
  parent.setAttribute('stroke-linejoin', 'round');

  for (const prim of symbol.primitives) {
    const el = doc.createElementNS(SVG_NS, prim.tag);
    if (prim.tag === 'path') {
      el.setAttribute('d', prim.d);
      el.setAttribute('fill', prim.fill === 'currentColor' ? color : 'none');
    } else if (prim.tag === 'circle') {
      el.setAttribute('cx', String(prim.cx));
      el.setAttribute('cy', String(prim.cy));
      el.setAttribute('r', String(prim.r));
      el.setAttribute('fill', prim.fill === 'currentColor' ? color : 'none');
    } else if (prim.tag === 'rect') {
      el.setAttribute('x', String(prim.x));
      el.setAttribute('y', String(prim.y));
      el.setAttribute('width', String(prim.width));
      el.setAttribute('height', String(prim.height));
      if (prim.rx !== undefined) el.setAttribute('rx', String(prim.rx));
      el.setAttribute('fill', prim.fill === 'currentColor' ? color : 'none');
    } else if (prim.tag === 'line') {
      el.setAttribute('x1', String(prim.x1));
      el.setAttribute('y1', String(prim.y1));
      el.setAttribute('x2', String(prim.x2));
      el.setAttribute('y2', String(prim.y2));
    } else if (prim.tag === 'polygon') {
      el.setAttribute('points', prim.points);
      el.setAttribute('fill', prim.fill === 'currentColor' ? color : 'none');
    }
    parent.appendChild(el);
  }
  return symbol;
}

/**
 * Create a standalone <svg> element for UI buttons and legends.
 */
export function createSvgIconElement(
  doc: Document,
  iconId: string,
  options: { readonly size?: number; readonly color?: string; readonly ariaLabel?: string } = {},
): SVGSVGElement {
  const size = options.size ?? 20;
  const color = options.color ?? 'currentColor';
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  if (options.ariaLabel) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', options.ariaLabel);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  appendIconPrimitives(doc, svg, iconId, color, 2);
  return svg;
}

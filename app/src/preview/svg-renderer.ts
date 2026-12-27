import { BUNDLED_FONT_FAMILY, getLineHeight, type FontWeight } from '../art/font-metrics.ts';
import { SVG_NS, appendIconPrimitives } from '../art/icons.ts';
import type { PageScene, SceneNode, TextRun } from '../contracts/scene.ts';

export interface RenderSceneOptions {
  readonly title?: string;
  readonly selectedNodeId?: string | null;
  readonly zoom?: number;
  readonly containerWidth?: number;
  readonly accentColor?: string;
  readonly onSelectNode?: (nodeId: string) => void;
}

const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d+)\s*\)|[a-zA-Z]{3,20})$/;

export function sanitizeColor(value: string, fallback = '#202729'): string {
  const trimmed = value.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

/**
 * Compute exact scaled CSS pixel dimensions preserving PageScene aspect ratio.
 */
export function computeScaledDimensions(
  pageWidth: number,
  pageHeight: number,
  options: { readonly containerWidth?: number; readonly zoom?: number } = {},
): { readonly width: number; readonly height: number; readonly scale: number } {
  const safeW = pageWidth > 0 ? pageWidth : 595;
  const safeH = pageHeight > 0 ? pageHeight : 842;
  const zoom = options.zoom && options.zoom > 0 ? options.zoom : 1;
  const baseScale = options.containerWidth && options.containerWidth > 0
    ? Math.min(1.5, options.containerWidth / safeW)
    : 1;
  const scale = baseScale * zoom;
  return {
    width: Math.round(safeW * scale * 100) / 100,
    height: Math.round(safeH * scale * 100) / 100,
    scale,
  };
}

function orderNodesByReadingOrder(page: PageScene): readonly SceneNode[] {
  if (page.readingOrder.length === 0) return page.nodes;
  const byId = new Map<string, SceneNode>();
  for (const node of page.nodes) {
    byId.set(node.id, node);
  }
  const ordered: SceneNode[] = [];
  const seen = new Set<string>();
  for (const id of page.readingOrder) {
    const found = byId.get(id);
    if (found && !seen.has(id)) {
      ordered.push(found);
      seen.add(id);
    }
  }
  for (const node of page.nodes) {
    if (!seen.has(node.id)) {
      ordered.push(node);
    }
  }
  return ordered;
}

function nodeLabelForAccessibility(node: SceneNode, textRuns: readonly TextRun[]): string {
  const inside = textRuns
    .filter((run) =>
      run.position.x >= node.bounds.x - 4 &&
      run.position.x <= node.bounds.x + node.bounds.width + 4 &&
      run.position.y >= node.bounds.y - 4 &&
      run.position.y <= node.bounds.y + node.bounds.height + 4,
    )
    .map((run) => run.text.trim())
    .filter(Boolean);
  if (inside.length > 0) {
    return `${node.role}: ${inside.join(' — ')}`;
  }
  return `${node.role} (${node.id})`;
}

/**
 * Render a PageScene into a safe <svg> element using createElementNS and textContent only.
 * Never uses innerHTML or raw string interpolation.
 */
export function renderPageSceneToSvg(
  doc: Document,
  page: PageScene,
  options: RenderSceneOptions = {},
): SVGSVGElement {
  const safeW = page.width > 0 ? page.width : 595;
  const safeH = page.height > 0 ? page.height : 842;

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${safeW} ${safeH}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('role', 'img');
  svg.setAttribute('data-page-width', String(safeW));
  svg.setAttribute('data-page-height', String(safeH));

  const dims = computeScaledDimensions(safeW, safeH, {
    containerWidth: options.containerWidth,
    zoom: options.zoom,
  });
  svg.setAttribute('width', String(dims.width));
  svg.setAttribute('height', String(dims.height));

  const titleText = options.title ?? 'Technical visual explainer page';
  svg.setAttribute('aria-label', titleText);

  const titleEl = doc.createElementNS(SVG_NS, 'title');
  titleEl.textContent = titleText;
  svg.appendChild(titleEl);

  // Page paper background
  const bg = doc.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', String(safeW));
  bg.setAttribute('height', String(safeH));
  bg.setAttribute('fill', sanitizeColor(page.background, '#ffffff'));
  bg.setAttribute('data-layer', 'background');
  svg.appendChild(bg);

  // Connector paths
  const pathsGroup = doc.createElementNS(SVG_NS, 'g');
  pathsGroup.setAttribute('data-layer', 'paths');
  for (const scenePath of page.paths) {
    if (scenePath.points.length < 2) continue;
    const polyline = doc.createElementNS(SVG_NS, 'polyline');
    const pts = scenePath.points.map((p) => `${p.x},${p.y}`).join(' ');
    polyline.setAttribute('points', pts);
    polyline.setAttribute('fill', 'none');
    polyline.setAttribute('stroke', sanitizeColor(scenePath.color, '#315f54'));
    polyline.setAttribute('stroke-width', String(Math.max(1, scenePath.width)));
    polyline.setAttribute('stroke-linecap', 'round');
    polyline.setAttribute('stroke-linejoin', 'round');
    if (scenePath.dashed) {
      polyline.setAttribute('stroke-dasharray', '6 4');
    }
    pathsGroup.appendChild(polyline);
  }
  svg.appendChild(pathsGroup);

  // Interactive nodes in reading order
  const nodesGroup = doc.createElementNS(SVG_NS, 'g');
  nodesGroup.setAttribute('data-layer', 'nodes');
  const accent = sanitizeColor(options.accentColor ?? '#315f54', '#315f54');
  const orderedNodes = orderNodesByReadingOrder(page);

  for (const node of orderedNodes) {
    const group = doc.createElementNS(SVG_NS, 'g');
    const isSelected = options.selectedNodeId === node.id;
    group.setAttribute('data-node-id', node.id);
    group.setAttribute('data-node-role', node.role);
    group.setAttribute('role', 'button');
    group.setAttribute('tabindex', '0');
    group.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    group.setAttribute('aria-label', nodeLabelForAccessibility(node, page.textRuns));

    const rect = doc.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(node.bounds.x));
    rect.setAttribute('y', String(node.bounds.y));
    rect.setAttribute('width', String(Math.max(0, node.bounds.width)));
    rect.setAttribute('height', String(Math.max(0, node.bounds.height)));
    rect.setAttribute('rx', '6');

    if (node.role === 'warning') {
      rect.setAttribute('fill', '#fdf6eb');
      rect.setAttribute('stroke', isSelected ? '#202729' : '#d59b52');
      rect.setAttribute('stroke-width', isSelected ? '2.5' : '1.5');
    } else if (node.role === 'title') {
      rect.setAttribute('fill', '#f6f4ef');
      rect.setAttribute('stroke', isSelected ? accent : 'none');
      rect.setAttribute('stroke-width', isSelected ? '2' : '0');
    } else {
      rect.setAttribute('fill', '#ffffff');
      rect.setAttribute('stroke', isSelected ? accent : '#bdc5bd');
      rect.setAttribute('stroke-width', isSelected ? '2.5' : '1.25');
    }

    group.appendChild(rect);

    if (options.onSelectNode) {
      const select = options.onSelectNode;
      group.addEventListener('click', () => select(node.id));
      group.addEventListener('keydown', (event: Event) => {
        const keyEvent = event as KeyboardEvent;
        if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
          keyEvent.preventDefault();
          select(node.id);
        }
      });
    }

    nodesGroup.appendChild(group);
  }
  svg.appendChild(nodesGroup);

  // Icons
  const iconsGroup = doc.createElementNS(SVG_NS, 'g');
  iconsGroup.setAttribute('data-layer', 'icons');
  for (const icon of page.icons) {
    const nested = doc.createElementNS(SVG_NS, 'svg');
    nested.setAttribute('x', String(icon.bounds.x));
    nested.setAttribute('y', String(icon.bounds.y));
    nested.setAttribute('width', String(Math.max(0, icon.bounds.width)));
    nested.setAttribute('height', String(Math.max(0, icon.bounds.height)));
    nested.setAttribute('viewBox', '0 0 24 24');
    nested.setAttribute('aria-hidden', 'true');
    nested.setAttribute('data-icon-id', icon.iconId);
    appendIconPrimitives(doc, nested, icon.iconId, sanitizeColor(icon.color, '#315f54'), 2);
    iconsGroup.appendChild(nested);
  }
  svg.appendChild(iconsGroup);

  // Text runs — strictly via textContent
  const textGroup = doc.createElementNS(SVG_NS, 'g');
  textGroup.setAttribute('data-layer', 'text');
  for (const run of page.textRuns) {
    const textEl = doc.createElementNS(SVG_NS, 'text');
    textEl.setAttribute('x', String(run.position.x));
    textEl.setAttribute('y', String(run.position.y));
    textEl.setAttribute('font-family', `${BUNDLED_FONT_FAMILY}, ui-sans-serif, system-ui, sans-serif`);
    textEl.setAttribute('font-size', String(run.fontSize));
    textEl.setAttribute('font-weight', String(run.fontWeight));
    textEl.setAttribute('fill', sanitizeColor(run.color, '#202729'));
    textEl.setAttribute('dominant-baseline', 'hanging');

    const lines = run.text.split(/\r?\n/);
    if (lines.length === 1) {
      textEl.textContent = run.text;
    } else {
      const stepY = getLineHeight(run.fontSize, run.fontWeight as FontWeight);
      lines.forEach((line, index) => {
        const tspan = doc.createElementNS(SVG_NS, 'tspan');
        tspan.setAttribute('x', String(run.position.x));
        if (index > 0) {
          tspan.setAttribute('dy', String(stepY));
        }
        tspan.textContent = line;
        textEl.appendChild(tspan);
      });
    }
    textGroup.appendChild(textEl);
  }
  svg.appendChild(textGroup);

  return svg;
}

import type { ExplainerFormat } from '../../contracts/project';
import type { ExplainerScene, PageScene } from '../../contracts/scene';
import { getIconDefinition } from '../../theme';

const SVG_NS = 'http://www.w3.org/2000/svg';

const FORMAT_LABELS: ReadonlyArray<{ readonly id: ExplainerFormat; readonly label: string }> = [
  { id: 'infographic', label: 'Infographic' },
  { id: 'flowchart', label: 'Flowchart' },
  { id: 'steps', label: 'Steps' },
  { id: 'cheat-sheet', label: 'Cheat-sheet' },
];

export interface CanvasViewProps {
  readonly scene: ExplainerScene;
  readonly activeFormat: ExplainerFormat;
  readonly suggestedFormat: ExplainerFormat;
  readonly selectedStepId: string | null;
  readonly zoom: number;
  readonly onChangeFormat: (format: ExplainerFormat) => void;
  readonly onChangeZoom: (zoom: number) => void;
  readonly onSelectNode: (stepId: string) => void;
  readonly onExportPage: (mode: 'download' | 'share') => void;
}

function renderPageSvg(
  page: PageScene,
  selectedStepId: string | null,
  zoom: number,
  onSelectNode: (stepId: string) => void,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ws-paper-page');
  svg.setAttribute('viewBox', `0 0 ${page.width} ${page.height}`);
  svg.style.width = `${Math.round(page.width * zoom)}px`;
  svg.style.height = 'auto';
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Explainer page preview');

  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', String(page.width));
  bg.setAttribute('height', String(page.height));
  bg.setAttribute('fill', page.background);
  svg.append(bg);

  for (const node of page.nodes) {
    if (node.role === 'title') continue;
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(node.bounds.x));
    rect.setAttribute('y', String(node.bounds.y));
    rect.setAttribute('width', String(node.bounds.width));
    rect.setAttribute('height', String(node.bounds.height));
    rect.setAttribute('rx', '6');
    const isSelected = selectedStepId !== null && node.sourceIds.includes(selectedStepId);
    rect.setAttribute('fill', node.role === 'warning' ? '#fff3e0' : '#fcfbf8');
    rect.setAttribute(
      'stroke',
      isSelected ? '#c37539' : node.role === 'warning' ? '#b85c00' : '#cfd5cd',
    );
    rect.setAttribute('stroke-width', isSelected ? '2.2' : '1.1');
    if (node.role === 'warning') {
      rect.setAttribute('stroke-dasharray', '5 3');
    }
    if (node.role === 'step') {
      rect.style.cursor = 'pointer';
      rect.addEventListener('click', () => onSelectNode(node.id));
    }
    svg.append(rect);
  }

  for (const pathItem of page.paths) {
    if (pathItem.points.length < 2) continue;
    const d = pathItem.points
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
      .join(' ');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', pathItem.color);
    path.setAttribute('stroke-width', String(pathItem.width));
    if (pathItem.dashed) path.setAttribute('stroke-dasharray', '5 4');
    svg.append(path);
  }

  for (const icon of page.icons) {
    const def = getIconDefinition(icon.iconId);
    const g = document.createElementNS(SVG_NS, 'g');
    const sx = icon.bounds.width / 24;
    const sy = icon.bounds.height / 24;
    g.setAttribute('transform', `translate(${icon.bounds.x}, ${icon.bounds.y}) scale(${sx}, ${sy})`);
    g.setAttribute('fill', 'none');
    g.setAttribute('stroke', icon.color);
    g.setAttribute('stroke-width', '2');
    g.setAttribute('stroke-linecap', 'round');
    g.setAttribute('stroke-linejoin', 'round');
    for (const d of def.paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      g.append(p);
    }
    svg.append(g);
  }

  for (const run of page.textRuns) {
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(run.position.x));
    text.setAttribute('y', String(run.position.y));
    text.setAttribute('font-size', String(run.fontSize));
    text.setAttribute('font-weight', String(run.fontWeight));
    text.setAttribute('fill', run.color);
    text.setAttribute('font-family', 'Inter, ui-sans-serif, system-ui, sans-serif');
    text.textContent = run.text;
    svg.append(text);
  }

  return svg;
}

export function renderCanvasView(props: CanvasViewProps): HTMLElement {
  const pane = document.createElement('section');
  pane.className = 'ws-pane';
  pane.setAttribute('aria-label', 'Visual canvas');

  const toolbar = document.createElement('div');
  toolbar.className = 'ws-canvas-toolbar';

  const pills = document.createElement('div');
  pills.className = 'ws-format-pills';
  pills.setAttribute('role', 'group');
  pills.setAttribute('aria-label', 'Explainer format');

  for (const fmt of FORMAT_LABELS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ws-pill';
    btn.setAttribute('aria-pressed', String(props.activeFormat === fmt.id));
    btn.textContent = fmt.id === props.suggestedFormat ? `${fmt.label} ★` : fmt.label;
    btn.addEventListener('click', () => props.onChangeFormat(fmt.id));
    pills.append(btn);
  }

  const zoomBar = document.createElement('div');
  zoomBar.className = 'ws-zoom-bar';

  const zoomOut = document.createElement('button');
  zoomOut.type = 'button';
  zoomOut.className = 'ws-btn ws-btn-secondary ws-btn-icon';
  zoomOut.setAttribute('aria-label', 'Zoom out');
  zoomOut.textContent = '−';
  zoomOut.addEventListener('click', () => props.onChangeZoom(Math.max(0.45, Number((props.zoom - 0.15).toFixed(2)))));

  const zoomReset = document.createElement('button');
  zoomReset.type = 'button';
  zoomReset.className = 'ws-btn ws-btn-secondary';
  zoomReset.textContent = `${Math.round(props.zoom * 100)}%`;
  zoomReset.setAttribute('aria-label', 'Reset zoom to 100%');
  zoomReset.addEventListener('click', () => props.onChangeZoom(1));

  const zoomIn = document.createElement('button');
  zoomIn.type = 'button';
  zoomIn.className = 'ws-btn ws-btn-secondary ws-btn-icon';
  zoomIn.setAttribute('aria-label', 'Zoom in');
  zoomIn.textContent = '+';
  zoomIn.addEventListener('click', () => props.onChangeZoom(Math.min(1.8, Number((props.zoom + 0.15).toFixed(2)))));

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.className = 'ws-btn ws-btn-secondary';
  downloadBtn.textContent = 'Download';
  downloadBtn.addEventListener('click', () => props.onExportPage('download'));

  const shareBtn = document.createElement('button');
  shareBtn.type = 'button';
  shareBtn.className = 'ws-btn ws-btn-primary';
  shareBtn.textContent = 'Share';
  shareBtn.addEventListener('click', () => props.onExportPage('share'));

  zoomBar.append(zoomOut, zoomReset, zoomIn, downloadBtn, shareBtn);
  toolbar.append(pills, zoomBar);
  pane.append(toolbar);

  const viewport = document.createElement('div');
  viewport.className = 'ws-canvas-viewport';

  for (const page of props.scene.pages) {
    viewport.append(renderPageSvg(page, props.selectedStepId, props.zoom, props.onSelectNode));
    if (page.diagnostics.length > 0) {
      const diag = document.createElement('div');
      diag.className = 'ws-alert-banner';
      diag.textContent = page.diagnostics.map((d) => d.message).join(' ');
      viewport.append(diag);
    }
  }

  pane.append(viewport);
  return pane;
}

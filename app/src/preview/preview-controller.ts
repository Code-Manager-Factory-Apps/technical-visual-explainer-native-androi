import { createSvgIconElement } from '../art/icons.ts';
import type { ExplainerScene } from '../contracts/scene.ts';
import { renderPageSceneToSvg } from './svg-renderer.ts';
import { renderTextEquivalentElement } from './text-equivalent.ts';

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3.0;
export const ZOOM_STEP = 0.25;

export interface PreviewState {
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly zoom: number;
  readonly selectedNodeId: string | null;
  readonly showTextEquivalent: boolean;
}

export interface PreviewControllerOptions {
  readonly root: HTMLElement;
  readonly document?: Document;
  readonly accentColor?: string;
  readonly onSelectNode?: (nodeId: string | null) => void;
  readonly onStateChange?: (state: PreviewState) => void;
}

export interface PreviewController {
  setScene(scene: ExplainerScene | null): void;
  setPage(index: number): void;
  nextPage(): void;
  prevPage(): void;
  setZoom(zoom: number): void;
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
  selectNode(nodeId: string | null): void;
  setTextEquivalentVisible(visible: boolean): void;
  getState(): PreviewState;
  destroy(): void;
}

export function clampZoom(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, rounded));
}

export function createPreviewController(options: PreviewControllerOptions): PreviewController {
  const doc = options.document ?? options.root.ownerDocument;
  let scene: ExplainerScene | null = null;
  let pageIndex = 0;
  let zoom = 1;
  let selectedNodeId: string | null = null;
  let showTextEquivalent = false;

  const wrapper = doc.createElement('section');
  wrapper.className = 'tve-preview';
  wrapper.setAttribute('aria-label', 'Explainer preview');

  // Toolbar
  const toolbar = doc.createElement('div');
  toolbar.className = 'tve-preview-toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Preview controls');

  const navGroup = doc.createElement('div');
  navGroup.className = 'tve-preview-group';

  const prevBtn = doc.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'tve-preview-btn';
  prevBtn.setAttribute('aria-label', 'Previous page');
  prevBtn.textContent = 'Prev';

  const pageLabel = doc.createElement('span');
  pageLabel.className = 'tve-preview-readout';
  pageLabel.setAttribute('data-testid', 'page-indicator');

  const nextBtn = doc.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'tve-preview-btn';
  nextBtn.setAttribute('aria-label', 'Next page');
  nextBtn.textContent = 'Next';

  navGroup.append(prevBtn, pageLabel, nextBtn);

  const zoomGroup = doc.createElement('div');
  zoomGroup.className = 'tve-preview-group';

  const zoomOutBtn = doc.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'tve-preview-btn';
  zoomOutBtn.setAttribute('aria-label', 'Zoom out');
  zoomOutBtn.textContent = '−';

  const zoomResetBtn = doc.createElement('button');
  zoomResetBtn.type = 'button';
  zoomResetBtn.className = 'tve-preview-btn tve-preview-zoom-readout';
  zoomResetBtn.setAttribute('aria-label', 'Reset zoom to 100%');
  zoomResetBtn.setAttribute('data-testid', 'zoom-indicator');

  const zoomInBtn = doc.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'tve-preview-btn';
  zoomInBtn.setAttribute('aria-label', 'Zoom in');
  zoomInBtn.textContent = '+';

  zoomGroup.append(zoomOutBtn, zoomResetBtn, zoomInBtn);

  const textToggleBtn = doc.createElement('button');
  textToggleBtn.type = 'button';
  textToggleBtn.className = 'tve-preview-btn tve-preview-toggle';
  textToggleBtn.setAttribute('aria-pressed', 'false');
  textToggleBtn.append(
    createSvgIconElement(doc, 'list', { size: 18 }),
  );
  const toggleTextSpan = doc.createElement('span');
  toggleTextSpan.textContent = 'Text view';
  textToggleBtn.appendChild(toggleTextSpan);

  toolbar.append(navGroup, zoomGroup, textToggleBtn);

  // Stage & accessible text equivalent
  const stage = doc.createElement('div');
  stage.className = 'tve-preview-stage';
  stage.setAttribute('tabindex', '0');
  stage.setAttribute('aria-label', 'Diagram canvas');

  const textPanel = doc.createElement('div');
  textPanel.className = 'tve-preview-text-panel';

  const liveRegion = doc.createElement('div');
  liveRegion.className = 'tve-sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('aria-atomic', 'true');

  wrapper.append(toolbar, stage, textPanel, liveRegion);
  options.root.replaceChildren(wrapper);

  function getState(): PreviewState {
    const totalPages = scene ? scene.pages.length : 0;
    return {
      pageIndex,
      totalPages,
      zoom,
      selectedNodeId,
      showTextEquivalent,
    };
  }

  function emitState(): void {
    options.onStateChange?.(getState());
  }

  function measureStageWidth(): number {
    const rect = stage.getBoundingClientRect?.();
    if (rect && rect.width > 0) {
      return Math.max(240, rect.width - 24);
    }
    return 640;
  }

  function render(): void {
    const totalPages = scene ? scene.pages.length : 0;
    if (totalPages === 0) {
      pageIndex = 0;
    } else if (pageIndex >= totalPages) {
      pageIndex = totalPages - 1;
    } else if (pageIndex < 0) {
      pageIndex = 0;
    }

    prevBtn.disabled = totalPages <= 1 || pageIndex <= 0;
    nextBtn.disabled = totalPages <= 1 || pageIndex >= totalPages - 1;
    zoomOutBtn.disabled = zoom <= MIN_ZOOM;
    zoomInBtn.disabled = zoom >= MAX_ZOOM;
    zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
    pageLabel.textContent = totalPages > 0 ? `Page ${pageIndex + 1} of ${totalPages}` : 'No pages';

    textToggleBtn.setAttribute('aria-pressed', showTextEquivalent ? 'true' : 'false');
    textPanel.className = showTextEquivalent
      ? 'tve-preview-text-panel is-visible'
      : 'tve-preview-text-panel tve-sr-only';

    const activeElement = doc.activeElement as HTMLElement | null;
    const focusedNodeId = activeElement?.getAttribute?.('data-node-id') ?? null;

    if (!scene || totalPages === 0) {
      const empty = doc.createElement('p');
      empty.className = 'tve-preview-empty';
      empty.textContent = 'No explainer page to preview yet.';
      stage.replaceChildren(empty);
      textPanel.replaceChildren();
      liveRegion.textContent = 'No explainer page loaded.';
      emitState();
      return;
    }

    const activePage = scene.pages[pageIndex];
    if (selectedNodeId && !activePage.nodes.some((n) => n.id === selectedNodeId)) {
      selectedNodeId = null;
    }

    const svg = renderPageSceneToSvg(doc, activePage, {
      title: `Explainer ${scene.format} — Page ${pageIndex + 1} of ${totalPages}`,
      selectedNodeId,
      zoom,
      containerWidth: measureStageWidth(),
      accentColor: options.accentColor,
      onSelectNode: (nodeId) => {
        selectedNodeId = nodeId;
        options.onSelectNode?.(nodeId);
        render();
      },
    });

    stage.replaceChildren(svg);
    const eqEl = renderTextEquivalentElement(doc, scene, pageIndex);
    textPanel.replaceChildren(eqEl);

    if (focusedNodeId) {
      const target = svg.querySelector?.(`[data-node-id="${focusedNodeId}"]`) as HTMLElement | null;
      target?.focus?.();
    }

    liveRegion.textContent = `Page ${pageIndex + 1} of ${totalPages}, ${Math.round(zoom * 100)}% zoom.`;
    emitState();
  }

  prevBtn.addEventListener('click', () => {
    if (pageIndex > 0) {
      pageIndex -= 1;
      render();
    }
  });

  nextBtn.addEventListener('click', () => {
    if (scene && pageIndex < scene.pages.length - 1) {
      pageIndex += 1;
      render();
    }
  });

  zoomOutBtn.addEventListener('click', () => {
    zoom = clampZoom(zoom - ZOOM_STEP);
    render();
  });

  zoomInBtn.addEventListener('click', () => {
    zoom = clampZoom(zoom + ZOOM_STEP);
    render();
  });

  zoomResetBtn.addEventListener('click', () => {
    zoom = 1;
    render();
  });

  textToggleBtn.addEventListener('click', () => {
    showTextEquivalent = !showTextEquivalent;
    render();
  });

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      if (pageIndex > 0) {
        event.preventDefault();
        pageIndex -= 1;
        render();
      }
    } else if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      if (scene && pageIndex < scene.pages.length - 1) {
        event.preventDefault();
        pageIndex += 1;
        render();
      }
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoom = clampZoom(zoom + ZOOM_STEP);
      render();
    } else if (event.key === '-') {
      event.preventDefault();
      zoom = clampZoom(zoom - ZOOM_STEP);
      render();
    } else if (event.key === '0') {
      event.preventDefault();
      zoom = 1;
      render();
    }
  };
  wrapper.addEventListener('keydown', onKeyDown);

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (scene) render();
    });
    resizeObserver.observe(stage);
  }

  render();

  return {
    setScene(nextScene) {
      scene = nextScene;
      pageIndex = 0;
      render();
    },
    setPage(index) {
      if (!scene || scene.pages.length === 0) return;
      pageIndex = Math.max(0, Math.min(scene.pages.length - 1, index));
      render();
    },
    nextPage() {
      if (scene && pageIndex < scene.pages.length - 1) {
        pageIndex += 1;
        render();
      }
    },
    prevPage() {
      if (pageIndex > 0) {
        pageIndex -= 1;
        render();
      }
    },
    setZoom(nextZoom) {
      zoom = clampZoom(nextZoom);
      render();
    },
    zoomIn() {
      zoom = clampZoom(zoom + ZOOM_STEP);
      render();
    },
    zoomOut() {
      zoom = clampZoom(zoom - ZOOM_STEP);
      render();
    },
    resetZoom() {
      zoom = 1;
      render();
    },
    selectNode(nodeId) {
      selectedNodeId = nodeId;
      options.onSelectNode?.(nodeId);
      render();
    },
    setTextEquivalentVisible(visible) {
      showTextEquivalent = visible;
      render();
    },
    getState,
    destroy() {
      resizeObserver?.disconnect();
      wrapper.removeEventListener('keydown', onKeyDown);
      options.root.replaceChildren();
    },
  };
}

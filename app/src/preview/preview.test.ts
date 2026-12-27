import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExplainerScene, PageScene } from '../contracts/scene.ts';
import {
  buildPageTextEquivalent,
  computeScaledDimensions,
  createPreviewController,
  formatSceneAsPlainText,
  renderPageSceneToSvg,
  renderTextEquivalentElement,
  sanitizeColor,
} from './index.ts';

class MockElement {
  tagName: string;
  attributes = new Map<string, string>();
  children: MockElement[] = [];
  parentNode: MockElement | null = null;
  listeners = new Map<string, Array<(e: any) => void>>();
  className = '';
  disabled = false;
  type = '';
  private _textContent = '';
  private mockDoc: MockDocument;

  constructor(doc: MockDocument, tagName: string) {
    this.mockDoc = doc;
    this.tagName = tagName;
  }

  get textContent(): string {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(value: string) {
    this._textContent = String(value);
    this.children = [];
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: MockElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  replaceChildren(...nodes: MockElement[]): void {
    this.children = [];
    this._textContent = '';
    for (const node of nodes) this.appendChild(node);
  }

  addEventListener(type: string, fn: (e: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (e: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((item) => item !== fn));
  }

  dispatchEvent(event: any): boolean {
    for (const fn of this.listeners.get(event.type) ?? []) {
      fn(event);
    }
    return true;
  }

  focus(): void {
    this.mockDoc.activeElement = this;
  }

  getBoundingClientRect(): { width: number; height: number } {
    return { width: this.mockDoc.viewportWidth, height: 700 };
  }

  querySelector(selector: string): MockElement | null {
    const match = selector.match(/^\[data-node-id="(.+)"\]$/);
    if (!match) return null;
    const targetId = match[1];
    const walk = (el: MockElement): MockElement | null => {
      if (el.getAttribute('data-node-id') === targetId) return el;
      for (const child of el.children) {
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(this);
  }

  findAll(predicate: (el: MockElement) => boolean): MockElement[] {
    const out: MockElement[] = [];
    const walk = (el: MockElement): void => {
      if (predicate(el)) out.push(el);
      for (const child of el.children) walk(child);
    };
    walk(this);
    return out;
  }
}

class MockDocument {
  activeElement: MockElement | null = null;
  viewportWidth = 1024;

  createElement(tag: string): MockElement {
    return new MockElement(this, tag);
  }

  createElementNS(_ns: string, tag: string): MockElement {
    return new MockElement(this, tag);
  }
}

function makeSampleScene(maliciousLabel = '<script>alert(1)</script>'): ExplainerScene {
  const page1: PageScene = {
    width: 595,
    height: 842,
    background: '#f6f4ef',
    nodes: [
      { id: 'n-title', bounds: { x: 40, y: 40, width: 515, height: 60 }, sourceIds: ['title'], role: 'title' },
      { id: 'n-step-2', bounds: { x: 40, y: 240, width: 515, height: 90 }, sourceIds: ['s2'], role: 'step' },
      { id: 'n-step-1', bounds: { x: 40, y: 120, width: 515, height: 90 }, sourceIds: ['s1'], role: 'step' },
    ],
    readingOrder: ['n-title', 'n-step-1', 'n-step-2'],
    paths: [
      { points: [{ x: 297, y: 210 }, { x: 297, y: 240 }], color: '#315f54', width: 2 },
    ],
    icons: [
      { iconId: 'router', bounds: { x: 52, y: 136, width: 24, height: 24 }, color: '#315f54' },
    ],
    textRuns: [
      { text: 'Router Setup Guide', position: { x: 56, y: 56 }, fontSize: 20, fontWeight: 700, color: '#202729', maxWidth: 480 },
      { text: maliciousLabel, position: { x: 88, y: 140 }, fontSize: 12, fontWeight: 400, color: '#202729', maxWidth: 440 },
      { text: 'Wait 30s for solid green LED', position: { x: 56, y: 260 }, fontSize: 12, fontWeight: 400, color: '#202729', maxWidth: 460 },
    ],
    diagnostics: [],
  };
  const page2: PageScene = {
    ...page1,
    nodes: [{ id: 'p2-warn', bounds: { x: 40, y: 40, width: 515, height: 80 }, sourceIds: ['w1'], role: 'warning' }],
    readingOrder: ['p2-warn'],
    textRuns: [{ text: 'Do not unplug during firmware update', position: { x: 56, y: 56 }, fontSize: 12, fontWeight: 700, color: '#202729', maxWidth: 460 }],
  };
  return {
    projectId: 'proj-1',
    revision: 1,
    format: 'steps',
    pages: [page1, page2],
  };
}

test('preview preserves PageScene aspect ratio at phone and desktop sizes', () => {
  const doc = new MockDocument();
  const scene = makeSampleScene('Connect WAN cable');
  const page = scene.pages[0];
  const expectedRatio = page.width / page.height;

  for (const width of [360, 1280]) {
    const dims = computeScaledDimensions(page.width, page.height, { containerWidth: width, zoom: 1 });
    const actualRatio = dims.width / dims.height;
    assert.ok(Math.abs(actualRatio - expectedRatio) < 0.001, `Aspect mismatch at width ${width}`);

    const svg = renderPageSceneToSvg(doc as unknown as Document, page, { containerWidth: width }) as unknown as MockElement;
    assert.equal(svg.getAttribute('viewBox'), '0 0 595 842');
    assert.equal(svg.getAttribute('data-page-width'), '595');
    assert.equal(svg.getAttribute('data-page-height'), '842');
  }
});

test('malicious labels display literally in SVG and text equivalent without element injection', () => {
  const doc = new MockDocument();
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '"><svg onload=alert(1)> & < >',
  ];

  for (const payload of payloads) {
    const scene = makeSampleScene(payload);
    const svg = renderPageSceneToSvg(doc as unknown as Document, scene.pages[0]) as unknown as MockElement;
    assert.equal(svg.findAll((el) => el.tagName === 'script' || el.tagName === 'img').length, 0);
    const textNodes = svg.findAll((el) => el.tagName === 'text');
    assert.ok(textNodes.some((n) => n.textContent === payload), `Missing literal payload in SVG: ${payload}`);

    const eqEl = renderTextEquivalentElement(doc as unknown as Document, scene, 0) as unknown as MockElement;
    assert.equal(eqEl.findAll((el) => el.tagName === 'script' || el.tagName === 'img').length, 0);
    assert.ok(eqEl.textContent.includes(payload), `Missing literal payload in text equivalent: ${payload}`);
  }

  assert.equal(sanitizeColor('red;background:url(javascript:alert(1))', '#202729'), '#202729');
});

test('text equivalent follows readingOrder rather than raw array order', () => {
  const scene = makeSampleScene('Connect WAN cable');
  const eq = buildPageTextEquivalent(scene.pages[0], 0, 2);
  assert.deepEqual(
    eq.entries.map((e) => e.nodeId),
    ['n-title', 'n-step-1', 'n-step-2'],
  );
  const plain = formatSceneAsPlainText(scene);
  assert.ok(plain.indexOf('Connect WAN cable') < plain.indexOf('Wait 30s'));
});

test('preview controller supports zoom, page navigation, and preserves node focus', () => {
  const doc = new MockDocument();
  const root = doc.createElement('div');
  const controller = createPreviewController({
    root: root as unknown as HTMLElement,
    document: doc as unknown as Document,
  });

  const scene = makeSampleScene('Step 1');
  controller.setScene(scene);
  assert.equal(controller.getState().pageIndex, 0);
  assert.equal(controller.getState().totalPages, 2);

  // Focus a node and zoom in — focus should remain on that node ID
  const svgBefore = root.findAll((el) => el.tagName === 'svg' && el.getAttribute('viewBox') === '0 0 595 842')[0];
  const nodeEl = svgBefore.querySelector('[data-node-id="n-step-1"]');
  assert.ok(nodeEl);
  nodeEl.focus();
  controller.zoomIn();
  assert.equal(controller.getState().zoom, 1.25);
  assert.equal(doc.activeElement?.getAttribute('data-node-id'), 'n-step-1');

  // Navigate pages
  controller.nextPage();
  assert.equal(controller.getState().pageIndex, 1);
  controller.nextPage(); // clamped at last page
  assert.equal(controller.getState().pageIndex, 1);
  controller.prevPage();
  assert.equal(controller.getState().pageIndex, 0);

  // Toggle text equivalent
  controller.setTextEquivalentVisible(true);
  assert.equal(controller.getState().showTextEquivalent, true);
  controller.destroy();
});

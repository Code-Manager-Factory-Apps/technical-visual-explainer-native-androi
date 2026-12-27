import type { ExplainerScene, PageScene, SceneDiagnostic, SceneNode, TextRun } from '../contracts/scene.ts';

export interface TextEquivalentEntry {
  readonly nodeId: string;
  readonly role: SceneNode['role'];
  readonly lines: readonly string[];
}

export interface PageTextEquivalent {
  readonly pageNumber: number;
  readonly totalPages: number;
  readonly entries: readonly TextEquivalentEntry[];
  readonly ungroupedLines: readonly string[];
  readonly diagnostics: readonly SceneDiagnostic[];
}

function pointInsideNode(run: TextRun, node: SceneNode): boolean {
  const { x, y, width, height } = node.bounds;
  return (
    run.position.x >= x - 4 &&
    run.position.x <= x + width + 4 &&
    run.position.y >= y - 4 &&
    run.position.y <= y + height + 4
  );
}

/**
 * Extract an accessible, reading-order text equivalent for a single PageScene.
 */
export function buildPageTextEquivalent(
  page: PageScene,
  pageIndex: number,
  totalPages: number,
): PageTextEquivalent {
  const nodeById = new Map<string, SceneNode>();
  for (const node of page.nodes) {
    nodeById.set(node.id, node);
  }

  const orderedNodes: SceneNode[] = [];
  const seenNodes = new Set<string>();
  for (const id of page.readingOrder) {
    const node = nodeById.get(id);
    if (node && !seenNodes.has(id)) {
      orderedNodes.push(node);
      seenNodes.add(id);
    }
  }
  for (const node of page.nodes) {
    if (!seenNodes.has(node.id)) {
      orderedNodes.push(node);
    }
  }

  const assignedRunIndices = new Set<number>();
  const entries: TextEquivalentEntry[] = [];

  for (const node of orderedNodes) {
    const lines: string[] = [];
    page.textRuns.forEach((run, idx) => {
      if (assignedRunIndices.has(idx)) return;
      if (pointInsideNode(run, node)) {
        assignedRunIndices.add(idx);
        const trimmed = run.text.trim();
        if (trimmed) lines.push(trimmed);
      }
    });
    if (lines.length > 0) {
      entries.push({
        nodeId: node.id,
        role: node.role,
        lines,
      });
    }
  }

  const ungroupedLines: string[] = [];
  page.textRuns.forEach((run, idx) => {
    if (!assignedRunIndices.has(idx)) {
      const trimmed = run.text.trim();
      if (trimmed) ungroupedLines.push(trimmed);
    }
  });

  return {
    pageNumber: pageIndex + 1,
    totalPages,
    entries,
    ungroupedLines,
    diagnostics: page.diagnostics,
  };
}

/**
 * Render an accessible DOM text equivalent for the active page (or all pages).
 * Uses textContent exclusively so malicious labels display literally.
 */
export function renderTextEquivalentElement(
  doc: Document,
  scene: ExplainerScene,
  pageIndex?: number,
): HTMLElement {
  const container = doc.createElement('section');
  container.className = 'preview-text-equivalent';
  container.setAttribute('aria-label', 'Accessible text equivalent');

  const indices = pageIndex !== undefined
    ? [Math.max(0, Math.min(scene.pages.length - 1, pageIndex))]
    : scene.pages.map((_, idx) => idx);

  for (const idx of indices) {
    const page = scene.pages[idx];
    if (!page) continue;
    const eq = buildPageTextEquivalent(page, idx, scene.pages.length);

    const pageSection = doc.createElement('article');
    pageSection.className = 'preview-text-page';

    const pageHeading = doc.createElement('h3');
    pageHeading.textContent = `Page ${eq.pageNumber} of ${eq.totalPages} (${scene.format})`;
    pageSection.appendChild(pageHeading);

    const list = doc.createElement('ol');
    list.className = 'preview-text-entries';

    for (const entry of eq.entries) {
      const li = doc.createElement('li');
      li.setAttribute('data-node-id', entry.nodeId);
      li.setAttribute('data-role', entry.role);

      const badge = doc.createElement('span');
      badge.className = 'preview-role-badge';
      badge.textContent = entry.role;

      const textSpan = doc.createElement('span');
      textSpan.className = 'preview-entry-text';
      textSpan.textContent = ` ${entry.lines.join(' — ')}`;

      li.append(badge, textSpan);
      list.appendChild(li);
    }

    for (const line of eq.ungroupedLines) {
      const li = doc.createElement('li');
      li.textContent = line;
      list.appendChild(li);
    }

    pageSection.appendChild(list);

    if (eq.diagnostics.length > 0) {
      const diagBox = doc.createElement('div');
      diagBox.className = 'preview-text-diagnostics';
      const diagHeading = doc.createElement('h4');
      diagHeading.textContent = 'Layout checks';
      diagBox.appendChild(diagHeading);

      const diagList = doc.createElement('ul');
      for (const d of eq.diagnostics) {
        const item = doc.createElement('li');
        item.textContent = `[${d.severity}] ${d.message}`;
        diagList.appendChild(item);
      }
      diagBox.appendChild(diagList);
      pageSection.appendChild(diagBox);
    }

    container.appendChild(pageSection);
  }

  return container;
}

export function formatSceneAsPlainText(scene: ExplainerScene): string {
  const parts: string[] = [];
  scene.pages.forEach((page, idx) => {
    const eq = buildPageTextEquivalent(page, idx, scene.pages.length);
    parts.push(`Page ${eq.pageNumber} of ${eq.totalPages}`);
    for (const entry of eq.entries) {
      parts.push(`- [${entry.role}] ${entry.lines.join(' — ')}`);
    }
    for (const line of eq.ungroupedLines) {
      parts.push(`- ${line}`);
    }
  });
  return parts.join('\n');
}

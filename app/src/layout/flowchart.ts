import type { Project } from '../contracts/project';
import { addFitWarning, addText, rect, wrapText, type MutablePage } from './measure';
import { begin, scene } from './common';

export function layoutFlowchart(project: Project) {
  const box = begin(project); const page = box.page;
  const steps = project.outline.steps;
  const ids = new Set(steps.map(s => s.id));
  const edges = project.outline.edges.filter(e => ids.has(e.from) && ids.has(e.to));
  const incoming = new Map(steps.map(s => [s.id, 0]));
  const outgoing = new Map(steps.map(s => [s.id, [] as string[]]));
  edges.forEach(e => { incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1); outgoing.get(e.from)?.push(e.to); });
  const roots = steps.filter(s => (incoming.get(s.id) ?? 0) === 0);
  const depth = new Map<string, number>(); const queue = roots.map(s => s.id);
  roots.forEach(s => depth.set(s.id, 0));
  while (queue.length) {
    const id = queue.shift()!;
    for (const to of outgoing.get(id) ?? []) {
      const next = (depth.get(id) ?? 0) + 1;
      if (next > (depth.get(to) ?? -1)) depth.set(to, next);
      if ((incoming.get(to) ?? 0) > 0) incoming.set(to, (incoming.get(to) ?? 0) - 1);
      if (incoming.get(to) === 0) queue.push(to);
    }
  }
  // Cycles and disconnected components remain visible in deterministic source order.
  steps.forEach((s, i) => { if (!depth.has(s.id)) depth.set(s.id, i ? (depth.get(steps[i - 1].id) ?? 0) + 1 : 0); });
  const levels = [...new Set([...depth.values()])].sort((a, b) => a - b);
  const grouped = levels.map(level => steps.filter(s => depth.get(s.id) === level));
  const columns = Math.max(1, grouped.length); const maxRows = Math.max(1, ...grouped.map(g => g.length));
  const areaW = box.right - box.x; const areaH = box.bottom - box.y - 16;
  const gapX = columns > 1 ? Math.min(24, areaW / (columns * 4)) : 0;
  const nodeW = Math.min(210, (areaW - gapX * (columns - 1)) / columns);
  const gapY = maxRows > 1 ? Math.min(20, areaH / (maxRows * 4)) : 0;
  const nodeH = Math.min(112, (areaH - gapY * (maxRows - 1)) / maxRows);
  const centers = new Map<string, { x: number; y: number }>(); const detailPages: MutablePage[] = [];
  grouped.forEach((group, col) => group.forEach((step, row) => {
    const x = box.x + col * (nodeW + gapX) + nodeW / 2;
    const y = box.y + row * (nodeH + gapY) + nodeH / 2;
    centers.set(step.id, { x, y });
    page.nodes.push({ id: `step:${step.id}`, bounds: rect(x - nodeW / 2, y - nodeH / 2, nodeW, nodeH), sourceIds: [step.id], role: 'step' });
    const captionWidth = nodeW - 20; const titleLines = wrapText(step.title, captionWidth, 10, 700); const captionLines = wrapText(step.caption, captionWidth, 9.5);
    const lineCapacity = Math.max(1, Math.floor((nodeH - 16) / 12));
    const visibleTitle = titleLines.slice(0, Math.min(titleLines.length, lineCapacity));
    const titleH = visibleTitle.length * 13;
    visibleTitle.forEach((line, i) => addText(page, line, x - nodeW / 2 + 10, y - nodeH / 2 + 8 + i * 13, captionWidth, 10, box.accent, 700, i === 0 ? step.id : undefined));
    const visibleCaption = captionLines.slice(0, Math.max(0, lineCapacity - visibleTitle.length));
    visibleCaption.forEach((line, i) => addText(page, line, x - nodeW / 2 + 10, y - nodeH / 2 + 9 + titleH + i * 12, captionWidth, 9.5, box.ink));
    if (titleLines.length + captionLines.length > lineCapacity) {
      addFitWarning(page, `Flowchart node “${step.title}” continues on a detail page.`, [step.id]);
      const detail = begin(project); detailPages.push(detail.page);
      const detailTitle = `Step detail: ${step.title}`;
      addText(detail.page, detailTitle, detail.x, detail.y, detail.right - detail.x, 14, detail.accent, 700, step.id);
      const detailLines = wrapText(step.caption, detail.right - detail.x, 11);
      const cap = Math.max(1, Math.floor((detail.bottom - detail.y - 28) / 14.3));
      detailLines.forEach((line, i) => {
        const pageIndex = Math.floor(i / cap); const lineIndex = i % cap;
        while (detailPages.length <= (detailPages.indexOf(detail.page) + pageIndex)) {
          const continuation = begin(project); detailPages.push(continuation.page);
          addText(continuation.page, `Step detail continued: ${step.title}`, continuation.x, continuation.y, continuation.right - continuation.x, 14, continuation.accent, 700, step.id);
        }
        const target = detailPages[detailPages.indexOf(detail.page) + pageIndex];
        addText(target, line, detail.x, detail.y + 22 + lineIndex * 14.3, detail.right - detail.x, 11, detail.ink, 400, i === 0 ? step.id : undefined);
      });
    }
  }));
  edges.forEach(edge => {
    const from = centers.get(edge.from); const to = centers.get(edge.to); if (!from || !to) return;
    const dx = to.x - from.x; const dy = to.y - from.y;
    const horizontal = Math.abs(dx) > Math.abs(dy);
    const start = horizontal
      ? { x: from.x + Math.sign(dx) * nodeW / 2, y: from.y }
      : { x: from.x, y: from.y + Math.sign(dy || 1) * nodeH / 2 };
    const end = horizontal
      ? { x: to.x - Math.sign(dx) * nodeW / 2, y: to.y }
      : { x: to.x, y: to.y - Math.sign(dy || 1) * nodeH / 2 };
    const mid = horizontal ? { x: (start.x + end.x) / 2, y: start.y } : { x: start.x, y: (start.y + end.y) / 2 };
    page.paths.push({ points: [start, mid, end], color: edge.kind === 'condition' ? box.accent : '#52636c', width: 1.4, dashed: edge.kind === 'condition' });
    const angle = Math.atan2(end.y - mid.y, end.x - mid.x); const arrow = 7; const spread = Math.PI / 6;
    page.paths.push({ points: [
      { x: end.x - arrow * Math.cos(angle - spread), y: end.y - arrow * Math.sin(angle - spread) },
      end,
      { x: end.x - arrow * Math.cos(angle + spread), y: end.y - arrow * Math.sin(angle + spread) }
    ], color: edge.kind === 'condition' ? box.accent : '#52636c', width: 1.4 });
    if (edge.label) addText(page, edge.label, mid.x - 35, mid.y - 13, 70, 9, box.ink, 500);
  });
  project.outline.warnings.forEach(w => {
    page.nodes.push({ id: `warning:${w.id}`, bounds: rect(box.x, box.bottom - 22, box.right - box.x, 18), sourceIds: [w.id], role: 'warning' });
    addText(page, 'CAUTION: see warning detail page', box.x + 4, box.bottom - 20, box.right - box.x - 8, 9, '#8a3d12', 600, w.id);
    const detail = begin(project); detailPages.push(detail.page);
    addText(detail.page, 'Warning detail', detail.x, detail.y, detail.right - detail.x, 14, '#8a3d12', 700, w.id);
    const lines = wrapText(w.text, detail.right - detail.x, 11); const cap = Math.max(1, Math.floor((detail.bottom - detail.y - 28) / 14.3));
    lines.forEach((line, i) => {
      const pageIndex = Math.floor(i / cap); const lineIndex = i % cap;
      while (detailPages.length <= detailPages.indexOf(detail.page) + pageIndex) {
        const continuation = begin(project); detailPages.push(continuation.page);
        addText(continuation.page, 'Warning detail continued', continuation.x, continuation.y, continuation.right - continuation.x, 14, '#8a3d12', 700, w.id);
      }
      const target = detailPages[detailPages.indexOf(detail.page) + pageIndex];
      addText(target, line, detail.x, detail.y + 22 + lineIndex * 14.3, detail.right - detail.x, 11, '#8a3d12', 400, i === 0 ? w.id : undefined);
    });
  });
  return scene(project, [page, ...detailPages]);
}

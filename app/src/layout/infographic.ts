import type { Project } from '../contracts/project';
import { addFitWarning, addText, rect, wrapText } from './measure';
import { begin, scene } from './common';

export function layoutInfographic(project: Project) {
  const box = begin(project); const page = box.page;
  const gap = 12; const cols = box.right - box.x > 560 ? 3 : 2;
  const cellW = (box.right - box.x - gap * (cols - 1)) / cols;
  const cards: { id: string; role: 'step' | 'term' | 'warning' | 'quantity'; label: string; body: string; number?: number }[] = [];
  project.outline.steps.forEach((s, i) => cards.push({ id: s.id, role: 'step', label: s.title, body: s.caption, number: i + 1 }));
  project.outline.terms.forEach(t => cards.push({ id: t.id, role: 'term', label: t.term, body: t.definition }));
  project.outline.quantities.forEach((q, i) => cards.push({ id: `quantity:${i}`, role: 'quantity', label: 'Measurement', body: q }));
  project.outline.warnings.forEach(w => cards.push({ id: w.id, role: 'warning', label: 'Caution', body: w.text }));
  let y = box.y; let rowH = 0; let col = 0; const omitted: string[] = [];
  for (const card of cards) {
    const bodySize = 10;
    const titleLines = wrapText(`${card.number ? `${card.number}. ` : ''}${card.label}`, cellW - 20, 11, 700).length;
    const bodyLines = wrapText(card.body, cellW - 20, bodySize).length;
    const h = Math.max(70, 30 + (titleLines + bodyLines) * 13);
    if (col >= cols) { y += rowH + 10; rowH = 0; col = 0; }
    if (y + h > box.bottom) { omitted.push(card.id); continue; }
    const x = box.x + col * (cellW + gap);
    page.nodes.push({ id: `${card.role}:${card.id}`, bounds: rect(x, y, cellW, h), sourceIds: [card.id], role: card.role });
    const color = card.role === 'warning' ? '#8a3d12' : box.ink;
    const titleH = addText(page, `${card.number ? `${card.number}. ` : ''}${card.label}`, x + 10, y + 10, cellW - 20, 11, card.role === 'step' ? box.accent : color, 700, card.id);
    addText(page, card.body, x + 10, y + 13 + titleH, cellW - 20, bodySize, color);
    rowH = Math.max(rowH, h); col++;
  }
  if (omitted.length) addFitWarning(page, `One-page fit issue: ${omitted.length} item(s) do not fit. Review or choose a multi-page format. Unplaced source IDs: ${omitted.join(', ')}.`, omitted);
  return scene(project, [page]);
}

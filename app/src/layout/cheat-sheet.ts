import type { Project } from '../contracts/project';
import { addText, rect, wrapText, type MutablePage } from './measure';
import { begin, nextPage, paginate } from './common';

export function layoutCheatSheet(project: Project) {
  const pages: MutablePage[] = []; let box = begin(project); pages.push(box.page); let y = box.y;
  const gutter = 18; const leftW = (box.right - box.x - gutter) * 0.34; const rightX = box.x + leftW + gutter; const rightW = box.right - rightX;
  const entries = [
    ...project.outline.terms.map(t => ({ id: t.id, label: t.term, value: t.definition, role: 'term' as const })),
    ...project.outline.quantities.map((q, i) => ({ id: `quantity:${i}`, label: 'Measurement', value: q, role: 'quantity' as const })),
    ...project.outline.warnings.map(w => ({ id: w.id, label: 'Caution', value: w.text, role: 'warning' as const }))
  ];
  for (const entry of entries) {
    const labels = wrapText(entry.label, leftW - 8, 10, 600); const values = wrapText(entry.value, rightW - 8, 10);
    const total = Math.max(labels.length, values.length); let offset = 0; let part = 0;
    while (offset < total) {
      if (box.bottom - y < 34 && y > box.y) { box = nextPage(project); pages.push(box.page); y = box.y; }
      const capacity = Math.max(1, Math.floor((box.bottom - y - 18) / 13));
      const count = Math.min(capacity, total - offset); const h = Math.max(34, 20 + count * 13);
      box.page.nodes.push({ id: `${entry.role}:${entry.id}${part ? `:continued:${part}` : ''}`, bounds: rect(box.x, y, box.right - box.x, h), sourceIds: [entry.id], role: entry.role });
      const labelColor = entry.role === 'warning' ? '#8a3d12' : box.accent;
      if (part === 0) labels.slice(offset, offset + count).forEach((line, i) => addText(box.page, line, box.x + 8, y + 9 + i * 13, leftW - 8, 10, labelColor, 600, i === 0 ? entry.id : undefined));
      else addText(box.page, 'Continued', box.x + 8, y + 9, leftW - 8, 10, box.accent, 600);
      values.slice(offset, offset + count).forEach((line, i) => addText(box.page, line, rightX, y + 9 + i * 13, rightW - 8, 10, entry.role === 'warning' ? '#8a3d12' : box.ink, 400, part === 0 && i === 0 ? entry.id : undefined));
      box.page.paths.push({ points: [{ x: box.x, y: y + h }, { x: box.right, y: y + h }], color: '#d8e0e3', width: 0.6 });
      y += h; offset += count; part++;
      if (offset < total) { box = nextPage(project); pages.push(box.page); y = box.y; }
    }
  }
  return paginate(project, pages);
}

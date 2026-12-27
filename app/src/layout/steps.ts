import type { Project } from '../contracts/project';
import { addText, rect, wrapText, type MutablePage } from './measure';
import { begin, nextPage, paginate } from './common';

export function layoutSteps(project: Project) {
  const pages: MutablePage[] = [];
  let box = begin(project); pages.push(box.page); let y = box.y;
  const textX = box.x + 42; const textW = box.right - textX - 10; const lineHeight = 13;
  const freshPage = () => { box = nextPage(project); pages.push(box.page); y = box.y; };
  for (const [index, step] of project.outline.steps.entries()) {
    const titleLines = wrapText(step.title, textW, 12, 700);
    const captionLines = wrapText(step.caption, textW, 10);
    const lines = [...titleLines, ...captionLines];
    let offset = 0; let part = 0;
    while (offset < lines.length) {
      const available = Math.max(1, Math.floor((box.bottom - y - 22) / lineHeight));
      if (available < 1 || (box.bottom - y < 28 && y > box.y)) { freshPage(); continue; }
      const chunk = lines.slice(offset, offset + available);
      const h = Math.max(38, (part ? 22 : 17) + chunk.length * lineHeight);
      const id = `step:${step.id}${part ? `:continued:${part}` : ''}`;
      box.page.nodes.push({ id, bounds: rect(box.x, y, box.right - box.x, h), sourceIds: [step.id], role: 'step' });
      if (!part) addText(box.page, String(index + 1), box.x + 10, y + 9, 28, 14, box.accent, 700, step.id);
      const heading = part ? 'Continued' : undefined;
      if (heading) addText(box.page, heading, textX, y + 7, textW, 9, box.accent, 600);
      chunk.forEach((line, i) => addText(box.page, line, textX, y + 8 + (heading ? 12 : 0) + i * lineHeight, textW, offset + i < titleLines.length ? 12 : 10, box.ink, offset + i < titleLines.length ? 700 : 400));
      y += h + 8; offset += chunk.length; part++;
      if (offset < lines.length) freshPage();
      else if (y + 30 > box.bottom && index < project.outline.steps.length - 1) freshPage();
    }
  }
  for (const warning of project.outline.warnings) {
    const lines = wrapText(warning.text, box.right - box.x - 24, 10, 600); let offset = 0; let part = 0;
    while (offset < lines.length) {
      if (box.bottom - y < 34 && y > box.y) freshPage();
      const capacity = Math.max(1, Math.floor((box.bottom - y - 18) / lineHeight));
      const chunk = lines.slice(offset, offset + capacity); const h = 16 + chunk.length * lineHeight;
      box.page.nodes.push({ id: `warning:${warning.id}${part ? `:continued:${part}` : ''}`, bounds: rect(box.x, y, box.right - box.x, h), sourceIds: [warning.id], role: 'warning' });
      chunk.forEach((line, i) => addText(box.page, `${part === 0 && i === 0 ? 'CAUTION  ' : ''}${line}`, box.x + 10, y + 7 + i * lineHeight, box.right - box.x - 20, 10, '#8a3d12', 600, part === 0 && i === 0 ? warning.id : undefined));
      y += h + 8; offset += chunk.length; part++;
      if (offset < lines.length) freshPage();
    }
  }
  return paginate(project, pages);
}

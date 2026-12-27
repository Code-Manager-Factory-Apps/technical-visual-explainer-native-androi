import type { PageOrientation } from '../contracts/project';
import type { PageScene, Rect, TextRun } from '../contracts/scene';

export const POINTS_PER_MM = 72 / 25.4;
export const PAGE_MARGIN = 34;
export const BODY_MIN = 10;

export function pageDimensions(size: 'A4' | 'Letter', orientation: PageOrientation): { width: number; height: number } {
  const portrait = size === 'A4' ? { width: 595.28, height: 841.89 } : { width: 612, height: 792 };
  return orientation === 'portrait' ? portrait : { width: portrait.height, height: portrait.width };
}

/** Conservative, deterministic estimate in points. Wide glyphs get more room than narrow glyphs. */
export function measureText(text: string, fontSize: number, weight: 400 | 500 | 600 | 700 = 400): number {
  let units = 0;
  for (const char of text) {
    if ('ilI.,:;!|\'`'.includes(char)) units += 0.27;
    else if ('MW@%&QG'.includes(char)) units += 0.88;
    else if (char === ' ') units += 0.31;
    else if (/[\u2e80-\u9fff\u{1f300}-\u{1faff}]/u.test(char)) units += 1;
    else units += 0.56;
  }
  return units * fontSize * (weight >= 600 ? 1.035 : 1);
}

export function wrapText(text: string, maxWidth: number, fontSize: number, weight: 400 | 500 | 600 | 700 = 400): string[] {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  if (!words.length) return [''];
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (measureText(candidate, fontSize, weight) <= maxWidth || !line) {
      if (!line && measureText(word, fontSize, weight) > maxWidth) {
        let part = '';
        for (const char of word) {
          if (part && measureText(part + char, fontSize, weight) > maxWidth) { lines.push(part); part = char; }
          else part += char;
        }
        line = part;
      } else line = candidate;
    } else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

export function addText(scene: MutablePage, text: string, x: number, y: number, width: number, size: number, color: string, weight: 400 | 500 | 600 | 700 = 400, sourceId?: string): number {
  const lines = wrapText(text, width, size, weight);
  lines.forEach((line, index) => scene.textRuns.push({ text: line, position: { x, y: y + index * size * 1.3 }, fontSize: size, fontWeight: weight, color, maxWidth: width }));
  if (sourceId) scene.readingOrder.push(sourceId);
  return Math.max(1, lines.length) * size * 1.3;
}

export interface MutablePage extends Omit<PageScene, 'textRuns' | 'paths' | 'icons' | 'nodes' | 'readingOrder' | 'diagnostics'> {
  textRuns: TextRun[]; paths: PageScene['paths'][number][]; icons: PageScene['icons'][number][];
  nodes: PageScene['nodes'][number][]; readingOrder: string[]; diagnostics: PageScene['diagnostics'][number][];
}
export function createPage(width: number, height: number): MutablePage {
  return { width, height, background: '#ffffff', textRuns: [], paths: [], icons: [], nodes: [], readingOrder: [], diagnostics: [] };
}
export function rect(x: number, y: number, width: number, height: number): Rect { return { x, y, width, height }; }
export function addFitWarning(page: MutablePage, message: string, sourceIds: readonly string[]): void {
  page.diagnostics.push({ severity: 'warning', code: 'dense', message, sourceIds: [...sourceIds] });
}
export function clamp(n: number, min: number, max: number): number { return Math.min(max, Math.max(min, n)); }

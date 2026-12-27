import type { Project } from '../contracts/project';
import type { ExplainerScene } from '../contracts/scene';
import { addText, createPage, pageDimensions, PAGE_MARGIN, type MutablePage } from './measure';

export function begin(project: Project): { page: MutablePage; width: number; height: number; x: number; right: number; y: number; bottom: number; ink: string; accent: string } {
  const { width, height } = pageDimensions(project.settings.pageSize, project.settings.orientation);
  const page = createPage(width, height);
  const x = PAGE_MARGIN;
  const right = width - PAGE_MARGIN;
  const y = PAGE_MARGIN;
  const bottom = height - PAGE_MARGIN;
  addText(page, project.title || project.outline.title || 'Visual explainer', x, y, right - x, 20, '#14212b', 700, 'document-title');
  return { page, width, height, x, right, y: y + 34, bottom, ink: '#18242d', accent: project.settings.accent || '#176b73' };
}

export function scene(project: Project, pages: MutablePage[]): ExplainerScene {
  return { projectId: project.id, revision: project.revision, format: project.settings.format, pages };
}

export function paginate(project: Project, pages: MutablePage[]): ExplainerScene { return scene(project, pages.length ? pages : [begin(project).page]); }

export function nextPage(project: Project): ReturnType<typeof begin> { return begin(project); }

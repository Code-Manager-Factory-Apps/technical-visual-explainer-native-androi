import type { Project, ProjectId } from '../../contracts/project';
import { createIconElement } from '../../theme';

export interface LibraryViewProps {
  readonly projects: readonly Project[];
  readonly activeProjectId: ProjectId | null;
  readonly storageWarning: string | null;
  readonly onOpenProject: (project: Project) => void;
  readonly onDeleteProject: (projectId: ProjectId) => void;
  readonly onExportBackup: () => void;
  readonly onNewGuide: () => void;
}

export function renderLibraryView(props: LibraryViewProps): HTMLElement {
  const container = document.createElement('section');
  container.className = 'ws-page-container';
  container.setAttribute('aria-label', 'Saved library');

  const headerCard = document.createElement('div');
  headerCard.className = 'ws-card';

  const heading = document.createElement('h1');
  heading.className = 'ws-heading';
  heading.textContent = 'Personal Library';

  const desc = document.createElement('p');
  desc.className = 'ws-muted';
  desc.textContent = 'Saved explainers stay on this device. Open any guide to continue editing or export a portable backup.';

  const headerActions = document.createElement('div');
  headerActions.className = 'ws-actions-row';

  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'ws-btn ws-btn-primary';
  newBtn.append(createIconElement('document', { size: 18 }), document.createTextNode('New explainer'));
  newBtn.addEventListener('click', () => props.onNewGuide());

  const backupBtn = document.createElement('button');
  backupBtn.type = 'button';
  backupBtn.className = 'ws-btn ws-btn-secondary';
  backupBtn.textContent = 'Export backup';
  backupBtn.addEventListener('click', () => props.onExportBackup());

  headerActions.append(newBtn, backupBtn);
  headerCard.append(heading, desc, headerActions);
  container.append(headerCard);

  if (props.storageWarning) {
    const warn = document.createElement('div');
    warn.className = 'ws-alert-banner';
    warn.setAttribute('role', 'alert');
    warn.textContent = props.storageWarning;
    container.append(warn);
  }

  if (props.projects.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ws-card';
    empty.textContent = 'No saved explainers yet. Decode a guide and save it to keep it here.';
    container.append(empty);
    return container;
  }

  for (const project of props.projects) {
    const card = document.createElement('article');
    card.className = 'ws-card';

    const title = document.createElement('h2');
    title.className = 'ws-subheading';
    title.textContent = project.title;

    const meta = document.createElement('p');
    meta.className = 'ws-muted';
    meta.textContent = `${project.settings.format} · ${project.outline.steps.length} steps · ${project.settings.pageSize} ${project.settings.orientation}`;

    const row = document.createElement('div');
    row.className = 'ws-actions-row';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = project.id === props.activeProjectId ? 'ws-btn ws-btn-primary' : 'ws-btn ws-btn-secondary';
    openBtn.textContent = project.id === props.activeProjectId ? 'Open (Active)' : 'Open in studio';
    openBtn.addEventListener('click', () => props.onOpenProject(project));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ws-btn ws-btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.setAttribute('aria-label', `Delete ${project.title}`);
    delBtn.addEventListener('click', () => props.onDeleteProject(project.id));

    row.append(openBtn, delBtn);
    card.append(title, meta, row);
    container.append(card);
  }

  return container;
}

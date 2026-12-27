import type { ExplainerFormat, Project, ProjectId } from '../contracts/project.ts';
import { createIconElement } from '../theme/index.ts';
import { filterAndSortProjects } from './library-controller.ts';
import type { LibraryFilter, LibrarySortOrder, LibraryState } from './types.ts';

export interface LibraryPanelProps {
  readonly state: LibraryState;
  readonly filter?: LibraryFilter;
  readonly sortOrder?: LibrarySortOrder;
  readonly onFilterChange?: (filter: LibraryFilter) => void;
  readonly onSortChange?: (sortOrder: LibrarySortOrder) => void;
  readonly onOpenProject: (project: Project) => void;
  readonly onDeleteProject: (projectId: ProjectId) => void;
  readonly onNewGuide: () => void;
  readonly onExportBackup: () => void;
  readonly onImportBackup: (bytes: Uint8Array, mode: 'merge' | 'replace') => void;
}

const FORMAT_LABELS: Record<ExplainerFormat | 'all', string> = {
  all: 'All formats',
  infographic: 'Infographic',
  flowchart: 'Flowchart',
  steps: 'Step-by-step',
  'cheat-sheet': 'Cheat-sheet',
};

function formatDateLabel(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function renderLibraryPanel(props: LibraryPanelProps): HTMLElement {
  const filter: LibraryFilter = props.filter ?? {};
  const sortOrder: LibrarySortOrder = props.sortOrder ?? 'updated-desc';
  const visibleProjects = filterAndSortProjects(props.state.projects, filter, sortOrder);

  const container = document.createElement('section');
  container.className = 'ws-page-container lib-panel';
  container.setAttribute('aria-label', 'Personal library');

  const headerCard = document.createElement('div');
  headerCard.className = 'ws-card';

  const heading = document.createElement('h1');
  heading.className = 'ws-heading';
  heading.textContent = 'Personal Library';

  const subtitle = document.createElement('p');
  subtitle.className = 'ws-muted';
  const tierLabel = props.state.storageTier === 'native-local' ? 'Local SQLite' : 'Browser IndexedDB';
  subtitle.textContent = `Stored offline on this device (${tierLabel}). Reopen any guide with its source, outline, and styling intact.`;

  const headerActions = document.createElement('div');
  headerActions.className = 'ws-actions-row';

  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'ws-btn ws-btn-primary';
  newBtn.append(createIconElement('document', { size: 18 }), document.createTextNode('New explainer'));
  newBtn.addEventListener('click', () => props.onNewGuide());

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'ws-btn ws-btn-secondary';
  exportBtn.textContent = 'Export portable backup';
  exportBtn.addEventListener('click', () => props.onExportBackup());

  const importModeSelect = document.createElement('select');
  importModeSelect.className = 'lib-select';
  importModeSelect.setAttribute('aria-label', 'Backup import mode');
  const mergeOpt = document.createElement('option');
  mergeOpt.value = 'merge';
  mergeOpt.textContent = 'Import: Merge';
  const replaceOpt = document.createElement('option');
  replaceOpt.value = 'replace';
  replaceOpt.textContent = 'Import: Replace all';
  importModeSelect.append(mergeOpt, replaceOpt);

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'ws-btn ws-btn-secondary';
  importBtn.textContent = 'Import backup';
  importBtn.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const buf = new Uint8Array(await file.arrayBuffer());
      const mode = importModeSelect.value === 'replace' ? 'replace' : 'merge';
      props.onImportBackup(buf, mode);
    };
    input.click();
  });

  headerActions.append(newBtn, exportBtn, importModeSelect, importBtn);
  headerCard.append(heading, subtitle, headerActions);
  container.append(headerCard);

  if (props.state.storageError || props.state.unsavedProjectIds.size > 0) {
    const alert = document.createElement('div');
    alert.className = 'ws-alert-banner lib-storage-alert';
    alert.setAttribute('role', 'alert');

    const msg = document.createElement('p');
    msg.textContent = props.state.storageError
      ? `${props.state.storageError.message} (${props.state.unsavedProjectIds.size} unsaved in this session)`
      : `${props.state.unsavedProjectIds.size} guide(s) have unsaved changes in memory. Download a portable backup to keep a copy.`;

    const backupNowBtn = document.createElement('button');
    backupNowBtn.type = 'button';
    backupNowBtn.className = 'ws-btn ws-btn-secondary';
    backupNowBtn.textContent = 'Download portable backup';
    backupNowBtn.addEventListener('click', () => props.onExportBackup());

    alert.append(msg, backupNowBtn);
    container.append(alert);
  }

  const controlsCard = document.createElement('div');
  controlsCard.className = 'ws-card lib-controls';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'lib-search';
  searchInput.placeholder = 'Search title, source text, or terms...';
  searchInput.setAttribute('aria-label', 'Search saved guides');
  searchInput.value = filter.query ?? '';
  searchInput.addEventListener('input', () => {
    props.onFilterChange?.({ ...filter, query: searchInput.value });
  });

  const formatSelect = document.createElement('select');
  formatSelect.className = 'lib-select';
  formatSelect.setAttribute('aria-label', 'Filter by format');
  for (const [value, label] of Object.entries(FORMAT_LABELS)) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    if ((filter.format ?? 'all') === value) opt.selected = true;
    formatSelect.append(opt);
  }
  formatSelect.addEventListener('change', () => {
    props.onFilterChange?.({
      ...filter,
      format: formatSelect.value as ExplainerFormat | 'all',
    });
  });

  const sortSelect = document.createElement('select');
  sortSelect.className = 'lib-select';
  sortSelect.setAttribute('aria-label', 'Sort saved guides');
  const recentOpt = document.createElement('option');
  recentOpt.value = 'updated-desc';
  recentOpt.textContent = 'Recently updated';
  recentOpt.selected = sortOrder === 'updated-desc';
  const titleOpt = document.createElement('option');
  titleOpt.value = 'title-asc';
  titleOpt.textContent = 'Title A–Z';
  titleOpt.selected = sortOrder === 'title-asc';
  sortSelect.append(recentOpt, titleOpt);
  sortSelect.addEventListener('change', () => {
    props.onSortChange?.(sortSelect.value === 'title-asc' ? 'title-asc' : 'updated-desc');
  });

  controlsCard.append(searchInput, formatSelect, sortSelect);
  container.append(controlsCard);

  if (props.state.isLoading) {
    const loadingCard = document.createElement('div');
    loadingCard.className = 'ws-card';
    loadingCard.textContent = 'Loading saved guides...';
    container.append(loadingCard);
    return container;
  }

  if (visibleProjects.length === 0) {
    const emptyCard = document.createElement('div');
    emptyCard.className = 'ws-card';
    emptyCard.textContent =
      props.state.projects.length === 0
        ? 'No saved explainers yet. Paste text or try the router setup sample to create your first guide.'
        : 'No saved explainers match the current search or format filter.';
    container.append(emptyCard);
    return container;
  }

  const list = document.createElement('div');
  list.className = 'lib-list';

  for (const project of visibleProjects) {
    const card = document.createElement('article');
    card.className = 'ws-card lib-card';
    if (project.id === props.state.activeProjectId) {
      card.setAttribute('data-active', 'true');
    }

    const titleRow = document.createElement('div');
    titleRow.className = 'lib-card-header';

    const title = document.createElement('h2');
    title.className = 'ws-subheading';
    title.textContent = project.title;
    titleRow.append(title);

    if (props.state.unsavedProjectIds.has(project.id)) {
      const unsavedBadge = document.createElement('span');
      unsavedBadge.className = 'lib-badge lib-badge-unsaved';
      unsavedBadge.textContent = 'Unsaved';
      titleRow.append(unsavedBadge);
    }

    const meta = document.createElement('p');
    meta.className = 'ws-muted';
    meta.textContent = `${FORMAT_LABELS[project.settings.format]} · ${project.outline.steps.length} steps · ${project.settings.pageSize} ${project.settings.orientation} · Updated ${formatDateLabel(project.updatedAt)}`;

    const actions = document.createElement('div');
    actions.className = 'ws-actions-row';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className =
      project.id === props.state.activeProjectId ? 'ws-btn ws-btn-primary' : 'ws-btn ws-btn-secondary';
    openBtn.textContent = project.id === props.state.activeProjectId ? 'Open (Active)' : 'Open in studio';
    openBtn.addEventListener('click', () => props.onOpenProject(project));

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'ws-btn ws-btn-danger';
    deleteBtn.textContent = 'Delete';
    deleteBtn.setAttribute('aria-label', `Delete ${project.title}`);
    deleteBtn.addEventListener('click', () => props.onDeleteProject(project.id));

    actions.append(openBtn, deleteBtn);
    card.append(titleRow, meta, actions);
    list.append(card);
  }

  container.append(list);
  return container;
}

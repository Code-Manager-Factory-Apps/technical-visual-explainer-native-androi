import type { ExplainerFormat, PageOrientation, PresentationSettings } from '../../contracts/project';
import { ACCENT_PRESETS, DEFAULT_STEP_ICON_ID, ORIGINAL_ICONS, createIconElement } from '../../theme';
import type { ProjectEditState } from '../types';

export interface InspectorViewProps {
  readonly state: ProjectEditState;
  readonly onUpdateSettings: (patch: Partial<PresentationSettings>) => void;
  readonly onSetStepIcon: (stepId: string, iconId: string) => void;
  readonly onSaveProject: () => void;
}

export function renderInspectorView(props: InspectorViewProps): HTMLElement {
  const { state } = props;
  const { settings, outline } = state.project;
  const pane = document.createElement('section');
  pane.className = 'ws-pane';
  pane.setAttribute('aria-label', 'Style and layout inspector');

  // Format selector
  const formatGroup = document.createElement('div');
  formatGroup.className = 'ws-control-group';
  const formatLabel = document.createElement('label');
  formatLabel.className = 'ws-control-label';
  formatLabel.htmlFor = 'ws-inspector-format';
  formatLabel.textContent = 'Format';

  const formatSelect = document.createElement('select');
  formatSelect.id = 'ws-inspector-format';
  formatSelect.className = 'ws-select';
  const formats: ReadonlyArray<{ readonly id: ExplainerFormat; readonly label: string }> = [
    { id: 'infographic', label: 'One-page infographic' },
    { id: 'flowchart', label: 'Flowchart' },
    { id: 'steps', label: 'Step-by-step visual' },
    { id: 'cheat-sheet', label: 'Comparison / cheat-sheet' },
  ];
  for (const f of formats) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.id === state.suggestedFormat ? `${f.label} (Suggested)` : f.label;
    opt.selected = settings.format === f.id;
    formatSelect.append(opt);
  }
  formatSelect.addEventListener('change', () => {
    props.onUpdateSettings({ format: formatSelect.value as ExplainerFormat });
  });
  formatGroup.append(formatLabel, formatSelect);

  // Orientation toggle
  const orientGroup = document.createElement('div');
  orientGroup.className = 'ws-control-group';
  const orientLabel = document.createElement('span');
  orientLabel.className = 'ws-control-label';
  orientLabel.textContent = 'Orientation';
  const orientRow = document.createElement('div');
  orientRow.className = 'ws-actions-row';
  for (const orientation of ['portrait', 'landscape'] as readonly PageOrientation[]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ws-pill';
    btn.setAttribute('aria-pressed', String(settings.orientation === orientation));
    btn.textContent = orientation === 'portrait' ? 'Portrait' : 'Landscape';
    btn.addEventListener('click', () => props.onUpdateSettings({ orientation }));
    orientRow.append(btn);
  }
  orientGroup.append(orientLabel, orientRow);

  // Page size toggle
  const sizeGroup = document.createElement('div');
  sizeGroup.className = 'ws-control-group';
  const sizeLabel = document.createElement('span');
  sizeLabel.className = 'ws-control-label';
  sizeLabel.textContent = 'Page size';
  const sizeRow = document.createElement('div');
  sizeRow.className = 'ws-actions-row';
  for (const pageSize of ['A4', 'Letter'] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ws-pill';
    btn.setAttribute('aria-pressed', String(settings.pageSize === pageSize));
    btn.textContent = pageSize;
    btn.addEventListener('click', () => props.onUpdateSettings({ pageSize }));
    sizeRow.append(btn);
  }
  sizeGroup.append(sizeLabel, sizeRow);

  // Accent swatches
  const accentGroup = document.createElement('div');
  accentGroup.className = 'ws-control-group';
  const accentLabel = document.createElement('span');
  accentLabel.className = 'ws-control-label';
  accentLabel.textContent = 'Accent colour';
  const swatchGrid = document.createElement('div');
  swatchGrid.className = 'ws-swatch-grid';

  for (const preset of ACCENT_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ws-accent-swatch';
    btn.style.backgroundColor = preset.hex;
    btn.setAttribute('aria-label', `${preset.name} accent`);
    btn.setAttribute('aria-pressed', String(settings.accent.toLowerCase() === preset.hex.toLowerCase()));
    btn.textContent = settings.accent.toLowerCase() === preset.hex.toLowerCase() ? '✓' : '';
    btn.addEventListener('click', () => props.onUpdateSettings({ accent: preset.hex }));
    swatchGrid.append(btn);
  }
  accentGroup.append(accentLabel, swatchGrid);

  // Icon picker for selected step
  const iconGroup = document.createElement('div');
  iconGroup.className = 'ws-control-group';
  const selectedStep = outline.steps.find((s) => s.id === state.selectedStepId) ?? outline.steps[0] ?? null;
  const iconLabel = document.createElement('span');
  iconLabel.className = 'ws-control-label';
  iconLabel.textContent = selectedStep ? `Step icon · ${selectedStep.title}` : 'Step icon';
  iconGroup.append(iconLabel);

  if (selectedStep) {
    const activeIconId = state.stepIcons[selectedStep.id] ?? DEFAULT_STEP_ICON_ID;
    const iconGrid = document.createElement('div');
    iconGrid.className = 'ws-swatch-grid';
    for (const icon of ORIGINAL_ICONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-icon-btn';
      btn.setAttribute('aria-label', `${icon.label} icon`);
      btn.setAttribute('aria-pressed', String(activeIconId === icon.id));
      btn.append(createIconElement(icon.id, { size: 20 }));
      btn.addEventListener('click', () => props.onSetStepIcon(selectedStep.id, icon.id));
      iconGrid.append(btn);
    }
    iconGroup.append(iconGrid);
  } else {
    const empty = document.createElement('p');
    empty.className = 'ws-muted';
    empty.textContent = 'Select or add a step to choose an icon.';
    iconGroup.append(empty);
  }

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'ws-btn ws-btn-primary';
  saveBtn.style.width = '100%';
  saveBtn.textContent = state.dirty ? 'Save to library *' : 'Saved in library';
  saveBtn.addEventListener('click', () => props.onSaveProject());

  pane.append(formatGroup, orientGroup, sizeGroup, accentGroup, iconGroup, saveBtn);
  return pane;
}

import { createIconElement } from '../../theme';
import type { ProjectEditState } from '../types';

export interface OutlineViewProps {
  readonly state: ProjectEditState;
  readonly onRenameTitle: (title: string) => void;
  readonly onSelectStep: (stepId: string, openInspector?: boolean) => void;
  readonly onRenameStep: (stepId: string, title: string, caption: string) => void;
  readonly onAddStep: (afterStepId?: string | null) => void;
  readonly onDeleteStep: (stepId: string) => void;
  readonly onMoveStep: (stepId: string, direction: 'up' | 'down') => void;
  readonly onRepairBranch: (
    edgeId: string,
    action: { readonly type: 'retarget'; readonly targetStepId: string } | { readonly type: 'remove' },
  ) => void;
}

export function renderOutlineView(props: OutlineViewProps): HTMLElement {
  const { state } = props;
  const { project } = state;
  const pane = document.createElement('section');
  pane.className = 'ws-pane';
  pane.setAttribute('aria-label', 'Outline review');

  // Guide title editor
  const titleGroup = document.createElement('div');
  titleGroup.className = 'ws-control-group';
  const titleLabel = document.createElement('label');
  titleLabel.className = 'ws-control-label';
  titleLabel.htmlFor = 'ws-guide-title';
  titleLabel.textContent = 'Guide title';
  const titleInput = document.createElement('input');
  titleInput.id = 'ws-guide-title';
  titleInput.type = 'text';
  titleInput.className = 'ws-input';
  titleInput.value = project.title;
  titleInput.addEventListener('change', () => {
    props.onRenameTitle(titleInput.value);
  });
  titleGroup.append(titleLabel, titleInput);
  pane.append(titleGroup);

  // Broken branches repair prompt
  if (state.brokenBranches.length > 0) {
    const alert = document.createElement('div');
    alert.className = 'ws-alert-banner ws-alert-danger';
    alert.setAttribute('role', 'alert');

    const alertTitle = document.createElement('strong');
    alertTitle.style.display = 'flex';
    alertTitle.style.alignItems = 'center';
    alertTitle.style.gap = '0.4rem';
    alertTitle.append(
      createIconElement('warning', { size: 18 }),
      document.createTextNode(
        `${state.brokenBranches.length} broken ${state.brokenBranches.length === 1 ? 'branch' : 'branches'} need repair`,
      ),
    );
    alert.append(alertTitle);

    for (const broken of state.brokenBranches) {
      const item = document.createElement('div');
      item.className = 'ws-branch-repair-item';

      const desc = document.createElement('span');
      desc.textContent = `Branch "${broken.label ?? broken.edgeId}" from "${broken.fromTitle}" points to a deleted step.`;
      item.append(desc);

      const row = document.createElement('div');
      row.className = 'ws-actions-row';

      if (project.outline.steps.length > 0) {
        const select = document.createElement('select');
        select.className = 'ws-select';
        select.setAttribute('aria-label', `Reconnect branch ${broken.edgeId} to step`);
        for (const step of project.outline.steps) {
          const opt = document.createElement('option');
          opt.value = step.id;
          opt.textContent = step.title;
          select.append(opt);
        }

        const reconnectBtn = document.createElement('button');
        reconnectBtn.type = 'button';
        reconnectBtn.className = 'ws-btn ws-btn-primary';
        reconnectBtn.textContent = 'Reconnect';
        reconnectBtn.addEventListener('click', () => {
          props.onRepairBranch(broken.edgeId, { type: 'retarget', targetStepId: select.value });
        });
        row.append(select, reconnectBtn);
      }

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'ws-btn ws-btn-danger';
      removeBtn.textContent = 'Remove branch';
      removeBtn.addEventListener('click', () => {
        props.onRepairBranch(broken.edgeId, { type: 'remove' });
      });
      row.append(removeBtn);

      item.append(row);
      alert.append(item);
    }

    pane.append(alert);
  }

  // Steps header + Add step button
  const stepsHeader = document.createElement('div');
  stepsHeader.style.display = 'flex';
  stepsHeader.style.alignItems = 'center';
  stepsHeader.style.justifyContent = 'space-between';
  stepsHeader.style.gap = '0.5rem';

  const stepsTitle = document.createElement('h2');
  stepsTitle.className = 'ws-subheading';
  stepsTitle.style.margin = '0';
  stepsTitle.textContent = `Steps (${project.outline.steps.length})`;

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'ws-btn ws-btn-secondary';
  addBtn.textContent = '+ Add step';
  addBtn.addEventListener('click', () => {
    props.onAddStep(state.selectedStepId);
  });

  stepsHeader.append(stepsTitle, addBtn);
  pane.append(stepsHeader);

  // Step list
  const list = document.createElement('ol');
  list.className = 'ws-step-list';

  project.outline.steps.forEach((step, index) => {
    const item = document.createElement('li');
    item.className = 'ws-step-card';
    item.dataset.stepId = step.id;
    item.dataset.selected = String(state.selectedStepId === step.id);
    item.tabIndex = 0;
    item.setAttribute('aria-label', `Step ${index + 1}: ${step.title}`);

    item.addEventListener('keydown', (event) => {
      if (event.altKey && event.key === 'ArrowUp') {
        event.preventDefault();
        props.onMoveStep(step.id, 'up');
      } else if (event.altKey && event.key === 'ArrowDown') {
        event.preventDefault();
        props.onMoveStep(step.id, 'down');
      }
    });

    const header = document.createElement('div');
    header.className = 'ws-step-header';

    const num = document.createElement('span');
    num.className = 'ws-step-num';
    num.textContent = String(index + 1);

    const iconBtn = document.createElement('button');
    iconBtn.type = 'button';
    iconBtn.className = 'ws-btn ws-btn-secondary ws-btn-icon';
    iconBtn.setAttribute('aria-label', `Choose icon for step ${index + 1}`);
    iconBtn.append(createIconElement(state.stepIcons[step.id], { size: 18 }));
    iconBtn.addEventListener('click', () => {
      props.onSelectStep(step.id, true);
    });

    const titleEdit = document.createElement('input');
    titleEdit.type = 'text';
    titleEdit.className = 'ws-input';
    titleEdit.value = step.title;
    titleEdit.setAttribute('aria-label', `Step ${index + 1} title`);
    titleEdit.addEventListener('focus', () => props.onSelectStep(step.id, false));
    titleEdit.addEventListener('change', () => {
      props.onRenameStep(step.id, titleEdit.value, step.caption);
    });

    header.append(num, iconBtn, titleEdit);

    const captionEdit = document.createElement('input');
    captionEdit.type = 'text';
    captionEdit.className = 'ws-input';
    captionEdit.value = step.caption;
    captionEdit.setAttribute('aria-label', `Step ${index + 1} caption`);
    captionEdit.addEventListener('focus', () => props.onSelectStep(step.id, false));
    captionEdit.addEventListener('change', () => {
      props.onRenameStep(step.id, titleEdit.value, captionEdit.value);
    });

    const controls = document.createElement('div');
    controls.className = 'ws-step-controls';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'ws-btn ws-btn-secondary';
    upBtn.textContent = 'Move up';
    upBtn.disabled = index === 0;
    upBtn.setAttribute('aria-label', `Move step ${index + 1} up`);
    upBtn.addEventListener('click', () => props.onMoveStep(step.id, 'up'));

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'ws-btn ws-btn-secondary';
    downBtn.textContent = 'Move down';
    downBtn.disabled = index === project.outline.steps.length - 1;
    downBtn.setAttribute('aria-label', `Move step ${index + 1} down`);
    downBtn.addEventListener('click', () => props.onMoveStep(step.id, 'down'));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ws-btn ws-btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.setAttribute('aria-label', `Delete step ${index + 1}`);
    delBtn.addEventListener('click', () => props.onDeleteStep(step.id));

    controls.append(upBtn, downBtn, delBtn);
    item.append(header, captionEdit, controls);
    list.append(item);
  });

  pane.append(list);

  // Warnings & Key terms summary
  if (project.outline.warnings.length > 0) {
    const warnCard = document.createElement('div');
    warnCard.className = 'ws-alert-banner';
    warnCard.style.marginTop = '1rem';
    const warnHeading = document.createElement('strong');
    warnHeading.style.display = 'flex';
    warnHeading.style.alignItems = 'center';
    warnHeading.style.gap = '0.35rem';
    warnHeading.append(
      createIconElement('warning', { size: 16 }),
      document.createTextNode(`Warnings (${project.outline.warnings.length})`),
    );
    warnCard.append(warnHeading);
    for (const w of project.outline.warnings) {
      const p = document.createElement('p');
      p.style.margin = '0.35rem 0 0';
      p.textContent = w.text;
      warnCard.append(p);
    }
    pane.append(warnCard);
  }

  return pane;
}

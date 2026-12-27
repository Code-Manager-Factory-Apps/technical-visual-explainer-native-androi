import type {
  ExplainerFormat,
  Outline,
  OutlineEdge,
  OutlineSection,
  OutlineStep,
  PresentationSettings,
  Project,
  SourceDocument,
} from '../contracts/project';
import { DEFAULT_STEP_ICON_ID } from '../theme/icons';
import { DEFAULT_ACCENT_HEX } from '../theme/tokens';
import { decodeSourceToOutline } from './sample';
import type { BrokenBranch, ProjectEditState } from './types';

function nextId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function suggestBestFormat(outline: Outline): ExplainerFormat {
  const hasConditions = outline.edges.some((edge) => edge.kind === 'condition');
  if (hasConditions) return 'flowchart';
  if (outline.steps.length <= 2 && (outline.terms.length >= 2 || outline.quantities.length >= 3)) {
    return 'cheat-sheet';
  }
  if (outline.steps.length >= 4 && outline.terms.length === 0 && outline.warnings.length === 0) {
    return 'steps';
  }
  return 'infographic';
}

export function findBrokenBranches(outline: Outline): readonly BrokenBranch[] {
  const stepMap = new Map(outline.steps.map((step) => [step.id, step]));
  const broken: BrokenBranch[] = [];
  for (const edge of outline.edges) {
    if (edge.kind !== 'condition') continue;
    const fromStep = stepMap.get(edge.from);
    const toStep = stepMap.get(edge.to);
    if (!fromStep || !toStep) {
      broken.push({
        edgeId: edge.id,
        fromStepId: edge.from,
        fromTitle: fromStep?.title ?? 'Deleted step',
        missingTargetId: !toStep ? edge.to : edge.from,
        label: edge.label,
      });
    }
  }
  return broken;
}

function rebuildSequenceEdges(steps: readonly OutlineStep[], existingEdges: readonly OutlineEdge[]): readonly OutlineEdge[] {
  const conditionEdges = existingEdges.filter((edge) => edge.kind === 'condition');
  const sequenceEdges: OutlineEdge[] = [];
  for (let i = 0; i < steps.length - 1; i++) {
    sequenceEdges.push({
      id: `seq-${i + 1}`,
      from: steps[i].id,
      to: steps[i + 1].id,
      kind: 'sequence',
    });
  }
  return [...sequenceEdges, ...conditionEdges];
}

function syncSections(sections: readonly OutlineSection[], steps: readonly OutlineStep[]): readonly OutlineSection[] {
  const validIds = new Set(steps.map((s) => s.id));
  if (sections.length === 0) {
    return steps.length > 0 ? [{ id: 'sec-1', heading: 'Steps', stepIds: steps.map((s) => s.id) }] : [];
  }
  const assigned = new Set<string>();
  const updated = sections.map((sec) => {
    const filtered = sec.stepIds.filter((id) => validIds.has(id));
    for (const id of filtered) assigned.add(id);
    return { ...sec, stepIds: filtered };
  });
  const unassigned = steps.map((s) => s.id).filter((id) => !assigned.has(id));
  if (unassigned.length > 0) {
    const first = updated[0];
    updated[0] = { ...first, stepIds: [...first.stepIds, ...unassigned] };
  }
  return updated;
}

function inferDefaultStepIcons(outline: Outline): Record<string, string> {
  const icons: Record<string, string> = {};
  for (const step of outline.steps) {
    const lower = `${step.title} ${step.caption}`.toLowerCase();
    if (lower.includes('router') || lower.includes('modem')) icons[step.id] = 'router';
    else if (lower.includes('cable') || lower.includes('port') || lower.includes('wan')) icons[step.id] = 'cable';
    else if (lower.includes('power') || lower.includes('plug')) icons[step.id] = 'power';
    else if (lower.includes('wifi') || lower.includes('wireless') || lower.includes('ssid')) icons[step.id] = 'wifi';
    else if (lower.includes('wait') || lower.includes('seconds') || lower.includes('min')) icons[step.id] = 'clock';
    else if (lower.includes('password') || lower.includes('wpa') || lower.includes('passphrase')) icons[step.id] = 'lock';
    else if (lower.includes('if ') || lower.includes('otherwise')) icons[step.id] = 'branch';
    else icons[step.id] = DEFAULT_STEP_ICON_ID;
  }
  return icons;
}

function commitOutlineEdit(
  state: ProjectEditState,
  outline: Outline,
  extra?: Partial<Pick<ProjectEditState, 'selectedStepId' | 'stepIcons' | 'dirty'>>,
  titleOverride?: string,
): ProjectEditState {
  const project: Project = {
    ...state.project,
    title: titleOverride ?? state.project.title,
    revision: state.project.revision + 1,
    outline,
    updatedAt: new Date().toISOString(),
  };
  return {
    ...state,
    project,
    stepIcons: extra?.stepIcons ?? state.stepIcons,
    selectedStepId: extra?.selectedStepId !== undefined ? extra.selectedStepId : state.selectedStepId,
    brokenBranches: findBrokenBranches(outline),
    suggestedFormat: suggestBestFormat(outline),
    dirty: extra?.dirty ?? true,
  };
}

export function createProjectFromSource(
  source: SourceDocument,
  decodeFn: (source: SourceDocument) => Outline = decodeSourceToOutline,
): ProjectEditState {
  const outline = decodeFn(source);
  const suggested = suggestBestFormat(outline);
  const project: Project = {
    schemaVersion: 1,
    id: nextId('proj'),
    revision: 1,
    title: outline.title,
    source,
    outline,
    settings: {
      format: suggested,
      orientation: 'portrait',
      accent: DEFAULT_ACCENT_HEX,
      pageSize: 'A4',
    },
    updatedAt: new Date().toISOString(),
  };
  return {
    project,
    stepIcons: inferDefaultStepIcons(outline),
    selectedStepId: outline.steps[0]?.id ?? null,
    brokenBranches: findBrokenBranches(outline),
    suggestedFormat: suggested,
    decodeCount: 1,
    dirty: false,
    storageWarning: null,
  };
}

export function createEditStateFromProject(project: Project): ProjectEditState {
  return {
    project,
    stepIcons: inferDefaultStepIcons(project.outline),
    selectedStepId: project.outline.steps[0]?.id ?? null,
    brokenBranches: findBrokenBranches(project.outline),
    suggestedFormat: suggestBestFormat(project.outline),
    decodeCount: 0,
    dirty: false,
    storageWarning: null,
  };
}

export function renameProjectTitle(state: ProjectEditState, rawTitle: string): ProjectEditState {
  const title = rawTitle.trim() || 'Untitled explainer';
  const outline: Outline = { ...state.project.outline, title };
  return commitOutlineEdit(state, outline, undefined, title);
}

export function renameStep(
  state: ProjectEditState,
  stepId: string,
  title: string,
  caption?: string,
): ProjectEditState {
  const steps = state.project.outline.steps.map((step) => {
    if (step.id !== stepId) return step;
    return {
      ...step,
      title: title.trim() || step.title,
      caption: caption !== undefined ? caption : step.caption,
    };
  });
  return commitOutlineEdit(state, { ...state.project.outline, steps });
}

export function addStep(
  state: ProjectEditState,
  afterStepId?: string | null,
  initial?: { readonly title?: string; readonly caption?: string },
): ProjectEditState {
  const current = state.project.outline.steps;
  const newId = nextId('step');
  const newStep: OutlineStep = {
    id: newId,
    title: initial?.title?.trim() || `Step ${current.length + 1}`,
    caption: initial?.caption?.trim() || 'Describe this step clearly.',
  };

  const insertAt = afterStepId ? current.findIndex((s) => s.id === afterStepId) + 1 : current.length;
  const idx = insertAt > 0 ? insertAt : current.length;
  const steps = [...current.slice(0, idx), newStep, ...current.slice(idx)];
  const edges = rebuildSequenceEdges(steps, state.project.outline.edges);
  const sections = syncSections(state.project.outline.sections, steps);

  return commitOutlineEdit(
    state,
    { ...state.project.outline, steps, edges, sections },
    {
      selectedStepId: newId,
      stepIcons: { ...state.stepIcons, [newId]: DEFAULT_STEP_ICON_ID },
    },
  );
}

export function deleteStep(state: ProjectEditState, stepId: string): ProjectEditState {
  const current = state.project.outline.steps;
  const removedIndex = current.findIndex((s) => s.id === stepId);
  if (removedIndex < 0) return state;

  const steps = current.filter((s) => s.id !== stepId);
  const edges = rebuildSequenceEdges(steps, state.project.outline.edges);
  const sections = syncSections(state.project.outline.sections, steps);

  const nextSelected =
    state.selectedStepId === stepId
      ? (steps[Math.min(removedIndex, steps.length - 1)]?.id ?? null)
      : state.selectedStepId;

  const nextIcons = { ...state.stepIcons };
  delete nextIcons[stepId];

  return commitOutlineEdit(
    state,
    { ...state.project.outline, steps, edges, sections },
    { selectedStepId: nextSelected, stepIcons: nextIcons },
  );
}

export function moveStep(
  state: ProjectEditState,
  stepId: string,
  directionOrIndex: 'up' | 'down' | number,
): ProjectEditState {
  const current = state.project.outline.steps;
  const fromIndex = current.findIndex((s) => s.id === stepId);
  if (fromIndex < 0) return state;

  const targetIndex =
    directionOrIndex === 'up'
      ? fromIndex - 1
      : directionOrIndex === 'down'
        ? fromIndex + 1
        : directionOrIndex;

  const clampedTarget = Math.max(0, Math.min(current.length - 1, targetIndex));
  if (clampedTarget === fromIndex) return state;

  const steps = [...current];
  const [moved] = steps.splice(fromIndex, 1);
  steps.splice(clampedTarget, 0, moved);

  const edges = rebuildSequenceEdges(steps, state.project.outline.edges);
  const sections = syncSections(state.project.outline.sections, steps);

  return commitOutlineEdit(
    state,
    { ...state.project.outline, steps, edges, sections },
    { selectedStepId: stepId },
  );
}

export function repairBranch(
  state: ProjectEditState,
  edgeId: string,
  action: { readonly type: 'retarget'; readonly targetStepId: string } | { readonly type: 'remove' },
): ProjectEditState {
  const validIds = new Set(state.project.outline.steps.map((s) => s.id));
  const edges =
    action.type === 'remove'
      ? state.project.outline.edges.filter((edge) => edge.id !== edgeId)
      : state.project.outline.edges.map((edge) => {
          if (edge.id !== edgeId) return edge;
          const nextFrom = validIds.has(edge.from) ? edge.from : action.targetStepId;
          const nextTo = validIds.has(edge.to) ? edge.to : action.targetStepId;
          return { ...edge, from: nextFrom, to: nextTo };
        });

  return commitOutlineEdit(state, { ...state.project.outline, edges });
}

export function setStepIcon(state: ProjectEditState, stepId: string, iconId: string): ProjectEditState {
  const project: Project = {
    ...state.project,
    revision: state.project.revision + 1,
    updatedAt: new Date().toISOString(),
  };
  return {
    ...state,
    project,
    stepIcons: { ...state.stepIcons, [stepId]: iconId },
    dirty: true,
  };
}

export function updateSettings(
  state: ProjectEditState,
  patch: Partial<PresentationSettings>,
): ProjectEditState {
  const project: Project = {
    ...state.project,
    revision: state.project.revision + 1,
    settings: { ...state.project.settings, ...patch },
    updatedAt: new Date().toISOString(),
  };
  return {
    ...state,
    project,
    dirty: true,
  };
}

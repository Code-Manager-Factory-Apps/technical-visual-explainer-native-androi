import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCENT_PRESETS, getPageDimensions } from '../theme/tokens.ts';
import {
  addStep,
  createProjectFromSource,
  deleteStep,
  moveStep,
  renameProjectTitle,
  renameStep,
  repairBranch,
  setStepIcon,
  updateSettings,
} from './project-editor.ts';
import { ROUTER_SAMPLE_DOCUMENT } from './sample.ts';
import { buildSceneFromProject } from './scene-builder.ts';

test('sample loads router setup guide with steps, warnings, terms, and conditional edge', () => {
  const state = createProjectFromSource(ROUTER_SAMPLE_DOCUMENT);
  assert.equal(state.decodeCount, 1);
  assert.equal(state.project.outline.steps.length, 7);
  assert.ok(state.project.outline.warnings.length >= 2);
  assert.ok(state.project.outline.terms.length >= 3);
  assert.ok(state.project.outline.edges.some((e) => e.kind === 'condition'));
  assert.equal(state.brokenBranches.length, 0);
  assert.equal(state.suggestedFormat, 'flowchart');
});

test('rename, add, move, and icon edits persist across all formats without re-decoding', () => {
  let state = createProjectFromSource(ROUTER_SAMPLE_DOCUMENT);
  const firstStepId = state.project.outline.steps[0].id;
  const secondStepId = state.project.outline.steps[1].id;

  state = renameProjectTitle(state, 'Custom Router Guide');
  state = renameStep(state, firstStepId, 'Place router centrally', 'Keep 1 m clear of concrete.');
  state = setStepIcon(state, firstStepId, 'router');
  state = moveStep(state, secondStepId, 'up');
  state = addStep(state, secondStepId, { title: 'Check modem lights', caption: 'Verify power LED.' });

  assert.equal(state.decodeCount, 1);
  assert.equal(state.project.title, 'Custom Router Guide');
  assert.equal(state.project.outline.steps[0].id, secondStepId);
  assert.equal(state.project.outline.steps[1].title, 'Check modem lights');
  assert.equal(state.project.outline.steps[2].id, firstStepId);
  assert.equal(state.stepIcons[firstStepId], 'router');

  const seqEdges = state.project.outline.edges.filter((e) => e.kind === 'sequence');
  assert.equal(seqEdges[0].from, secondStepId);
  assert.equal(seqEdges[0].to, state.project.outline.steps[1].id);

  for (const format of ['infographic', 'flowchart', 'steps', 'cheat-sheet']) {
    state = updateSettings(state, { format });
    assert.equal(state.decodeCount, 1);
    const scene = buildSceneFromProject(state.project, state.stepIcons);
    assert.equal(scene.format, format);
    const stepNodes = scene.pages[0].nodes.filter((n) => n.role === 'step');
    assert.equal(stepNodes[0].id, secondStepId);
    assert.ok(scene.pages[0].textRuns.some((r) => r.text.includes('Custom Router Guide')));
  }
});

test('deleting a conditional branch target flags broken branch and supports repair', () => {
  let state = createProjectFromSource(ROUTER_SAMPLE_DOCUMENT);
  const condEdge = state.project.outline.edges.find((e) => e.kind === 'condition');
  assert.ok(condEdge, 'expected conditional edge in router sample');

  state = deleteStep(state, condEdge.to);
  assert.equal(state.brokenBranches.length, 1);
  assert.equal(state.brokenBranches[0].edgeId, condEdge.id);
  assert.equal(state.brokenBranches[0].missingTargetId, condEdge.to);

  const sceneWithBroken = buildSceneFromProject(state.project, state.stepIcons);
  assert.ok(sceneWithBroken.pages[0].diagnostics.some((d) => d.severity === 'warning'));

  const fallbackTarget = state.project.outline.steps[state.project.outline.steps.length - 1].id;
  state = repairBranch(state, condEdge.id, { type: 'retarget', targetStepId: fallbackTarget });
  assert.equal(state.brokenBranches.length, 0);

  state = deleteStep(state, fallbackTarget);
  assert.equal(state.brokenBranches.length, 1);
  state = repairBranch(state, condEdge.id, { type: 'remove' });
  assert.equal(state.brokenBranches.length, 0);
});

test('orientation, pageSize, and accent update page dimensions and colors', () => {
  let state = createProjectFromSource(ROUTER_SAMPLE_DOCUMENT);
  const cobalt = ACCENT_PRESETS[1].hex;

  state = updateSettings(state, {
    orientation: 'landscape',
    pageSize: 'Letter',
    accent: cobalt,
  });

  const expected = getPageDimensions('Letter', 'landscape');
  const scene = buildSceneFromProject(state.project, state.stepIcons);
  assert.equal(scene.pages[0].width, expected.width);
  assert.equal(scene.pages[0].height, expected.height);
  assert.ok(scene.pages[0].paths.some((p) => p.color === cobalt));
});

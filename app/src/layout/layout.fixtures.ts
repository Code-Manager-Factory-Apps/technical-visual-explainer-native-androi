import type { Project } from '../contracts/project';
import { layoutProject } from './index';

const base: Project = {
  schemaVersion: 1, id: 'fixture', revision: 1, title: 'Router setup', updatedAt: '2026-01-01T00:00:00Z',
  source: { text: 'Connect power. If the light is red, restart. Otherwise continue.', kind: 'plain-text', pageOffsets: [] },
  outline: {
    title: 'Router setup', sections: [],
    steps: [
      { id: 'power', title: 'Connect power', caption: 'Plug in the router and wait for the light.' },
      { id: 'check', title: 'Check the light', caption: 'Choose the next action based on the light.' },
      { id: 'restart', title: 'Restart router', caption: 'Unplug for ten seconds, then reconnect.' },
      { id: 'continue', title: 'Continue setup', caption: 'Open the setup page.' }
    ],
    terms: [{ id: 'wan', term: 'WAN port', definition: 'The socket that connects the router to the internet.' }, { id: 'ssid', term: 'Network name', definition: 'The name shown when devices find Wi-Fi.' }],
    quantities: ['10 seconds', '2.4 GHz'],
    warnings: [{ id: 'caution', text: 'Keep the router dry and use the supplied power adapter.' }],
    edges: [
      { id: 'e1', from: 'power', to: 'check', kind: 'sequence' },
      { id: 'e2', from: 'check', to: 'restart', kind: 'condition', label: 'red light' },
      { id: 'e3', from: 'check', to: 'continue', kind: 'condition', label: 'otherwise' }
    ]
  },
  settings: { format: 'flowchart', orientation: 'portrait', accent: '#176b73', pageSize: 'A4' }
};

function assert(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(`Layout fixture failed: ${message}`); }
function checkBounds(scene: ReturnType<typeof layoutProject>): void {
  scene.pages.forEach(page => {
    for (const run of page.textRuns) assert(run.position.x >= 0 && run.position.x + run.maxWidth <= page.width + 0.01 && run.position.y >= 0 && run.position.y < page.height, 'text starts within the bounded page');
    for (const node of page.nodes) assert(node.bounds.x >= 0 && node.bounds.y >= 0 && node.bounds.x + node.bounds.width <= page.width + 0.01 && node.bounds.y + node.bounds.height <= page.height + 0.01, 'node bounds remain on page');
  });
}

/** Run by the build fixture harness; covers both papers and both orientations. */
export function verifyLayoutFixtures(): void {
  for (const pageSize of ['A4', 'Letter'] as const) for (const orientation of ['portrait', 'landscape'] as const) {
    const project = { ...base, settings: { ...base.settings, pageSize, orientation } };
    const flow = layoutProject(project);
    checkBounds(flow);
    const stepNodes = flow.pages.flatMap(p => p.nodes).filter(n => n.role === 'step');
    assert(stepNodes.length === 4, 'flowchart contains every real step destination');
    assert(flow.pages[0].paths.length >= project.outline.edges.length * 2, 'flowchart has directed connector and arrowhead for every source edge');
    for (const edge of project.outline.edges) {
      const target = stepNodes.find(n => n.sourceIds.includes(edge.to));
      assert(!!target, `edge ${edge.id} has a real destination node`);
      const hasArrowAtDestination = flow.pages[0].paths.some(path => path.points.length === 3 && Math.abs(path.points[1].x - Math.min(Math.max(path.points[1].x, target.bounds.x), target.bounds.x + target.bounds.width)) < 0.1 && Math.abs(path.points[1].y - Math.min(Math.max(path.points[1].y, target.bounds.y), target.bounds.y + target.bounds.height)) < 0.1);
      assert(hasArrowAtDestination, `edge ${edge.id} arrowhead points into its declared destination`);
    }
    assert(flow.pages.flatMap(p => p.textRuns).some(r => r.text.includes('otherwise')), 'branch label is visible');

    const steps = layoutProject({ ...project, settings: { ...project.settings, format: 'steps' } }); checkBounds(steps);
    const numbered = steps.pages.flatMap(p => p.textRuns).map(r => r.text);
    assert(['1', '2', '3', '4'].every(n => numbered.includes(n)), 'timeline numbering is complete');
    assert(steps.pages.flatMap(p => p.textRuns).some(r => r.text.includes('CAUTION')), 'timeline warning is retained');

    const sheet = layoutProject({ ...project, settings: { ...project.settings, format: 'cheat-sheet' } }); checkBounds(sheet);
    const sheetRuns = sheet.pages.flatMap(p => p.textRuns);
    const wan = sheetRuns.find(r => r.text === 'WAN port'); const definition = sheetRuns.find(r => r.text.includes('socket that connects'));
    assert(!!wan && !!definition && definition.position.x > wan.position.x, 'comparison labels and values use aligned columns');
    assert(sheetRuns.some(r => r.text.includes('Keep the router dry')), 'comparison warning is retained');

    const infographic = layoutProject({ ...project, settings: { ...project.settings, format: 'infographic' } }); checkBounds(infographic);
    assert(infographic.pages.length === 1, 'infographic remains one page');
    assert(infographic.pages[0].textRuns.some(r => r.text.includes('Keep the router dry')), 'warning is retained on infographic');
  }
  const dense = { ...base, outline: { ...base.outline, steps: Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, title: `Step ${i + 1}`, caption: 'Dense content remains accounted for.' })) }, settings: { ...base.settings, format: 'infographic' as const } };
  const denseScene = layoutProject(dense); checkBounds(denseScene);
  assert(denseScene.pages[0].diagnostics.some(d => d.code === 'dense'), 'dense one-page input reports unplaced items');
}

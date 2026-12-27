import type { Project } from '../contracts/project';
import type { ExplainerScene } from '../contracts/scene';
import { layoutCheatSheet } from './cheat-sheet';
import { layoutFlowchart } from './flowchart';
import { layoutInfographic } from './infographic';
import { layoutSteps } from './steps';

export { measureText, wrapText, pageDimensions } from './measure';
export { layoutCheatSheet } from './cheat-sheet';
export { layoutFlowchart } from './flowchart';
export { layoutInfographic } from './infographic';
export { layoutSteps } from './steps';

export function layoutProject(project: Project): ExplainerScene {
  switch (project.settings.format) {
    case 'infographic': return layoutInfographic(project);
    case 'flowchart': return layoutFlowchart(project);
    case 'steps': return layoutSteps(project);
    case 'cheat-sheet': return layoutCheatSheet(project);
  }
}

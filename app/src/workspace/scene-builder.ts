import type { Project } from '../contracts/project';
import type {
  ExplainerScene,
  PageScene,
  Rect,
  SceneDiagnostic,
  SceneIcon,
  SceneNode,
  ScenePath,
  TextRun,
} from '../contracts/scene';
import { DEFAULT_STEP_ICON_ID } from '../theme/icons';
import { THEME_COLORS, getPageDimensions } from '../theme/tokens';
import { findBrokenBranches } from './project-editor';

const MARGIN_PT = 34; // ~12mm print margin

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function buildSceneFromProject(
  project: Project,
  stepIcons: Readonly<Record<string, string>> = {},
): ExplainerScene {
  const { width, height } = getPageDimensions(project.settings.pageSize, project.settings.orientation);
  const accent = project.settings.accent;
  const format = project.settings.format;
  const outline = project.outline;

  const textRuns: TextRun[] = [];
  const paths: ScenePath[] = [];
  const icons: SceneIcon[] = [];
  const nodes: SceneNode[] = [];
  const readingOrder: string[] = [];
  const diagnostics: SceneDiagnostic[] = [];

  const broken = findBrokenBranches(outline);
  if (broken.length > 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'collision',
      message: `${broken.length} conditional ${broken.length === 1 ? 'branch needs' : 'branches need'} repair.`,
      sourceIds: broken.map((b) => b.edgeId),
    });
  }

  const contentWidth = width - MARGIN_PT * 2;
  const titleId = 'node-title';
  const titleBounds: Rect = { x: MARGIN_PT, y: MARGIN_PT, width: contentWidth, height: 48 };
  nodes.push({ id: titleId, bounds: titleBounds, sourceIds: ['title'], role: 'title' });
  readingOrder.push(titleId);

  textRuns.push({
    text: truncate(project.title, 64),
    position: { x: MARGIN_PT, y: MARGIN_PT + 20 },
    fontSize: 18,
    fontWeight: 700,
    color: THEME_COLORS.inkPrimary,
    maxWidth: contentWidth,
  });
  textRuns.push({
    text: `${format.toUpperCase()} · ${project.settings.pageSize} ${project.settings.orientation}`,
    position: { x: MARGIN_PT, y: MARGIN_PT + 38 },
    fontSize: 10,
    fontWeight: 500,
    color: accent,
    maxWidth: contentWidth,
  });
  paths.push({
    points: [
      { x: MARGIN_PT, y: MARGIN_PT + 46 },
      { x: width - MARGIN_PT, y: MARGIN_PT + 46 },
    ],
    color: accent,
    width: 2,
  });

  const bodyTop = MARGIN_PT + 62;
  const bodyBottom = height - MARGIN_PT;

  if (format === 'cheat-sheet') {
    const colGap = 16;
    const colWidth = (contentWidth - colGap) / 2;
    let leftY = bodyTop;
    let rightY = bodyTop;

    textRuns.push({
      text: 'KEY TERMS & DEFINITIONS',
      position: { x: MARGIN_PT, y: leftY + 12 },
      fontSize: 11,
      fontWeight: 700,
      color: accent,
      maxWidth: colWidth,
    });
    leftY += 22;

    for (const term of outline.terms) {
      const boxH = 44;
      const bounds: Rect = { x: MARGIN_PT, y: leftY, width: colWidth, height: boxH };
      nodes.push({ id: term.id, bounds, sourceIds: [term.id], role: 'term' });
      readingOrder.push(term.id);
      textRuns.push({
        text: truncate(term.term, 28),
        position: { x: MARGIN_PT + 8, y: leftY + 16 },
        fontSize: 11,
        fontWeight: 700,
        color: THEME_COLORS.inkPrimary,
        maxWidth: colWidth - 16,
      });
      textRuns.push({
        text: truncate(term.definition, 62),
        position: { x: MARGIN_PT + 8, y: leftY + 32 },
        fontSize: 10,
        fontWeight: 400,
        color: THEME_COLORS.inkSecondary,
        maxWidth: colWidth - 16,
      });
      leftY += boxH + 8;
    }

    if (outline.quantities.length > 0) {
      textRuns.push({
        text: `NUMBERS: ${outline.quantities.join(' · ')}`,
        position: { x: MARGIN_PT, y: leftY + 14 },
        fontSize: 10,
        fontWeight: 600,
        color: THEME_COLORS.inkPrimary,
        maxWidth: colWidth,
      });
    }

    const rightX = MARGIN_PT + colWidth + colGap;
    textRuns.push({
      text: 'QUICK STEPS',
      position: { x: rightX, y: rightY + 12 },
      fontSize: 11,
      fontWeight: 700,
      color: accent,
      maxWidth: colWidth,
    });
    rightY += 22;

    outline.steps.forEach((step, idx) => {
      if (rightY + 40 > bodyBottom) return;
      const bounds: Rect = { x: rightX, y: rightY, width: colWidth, height: 38 };
      nodes.push({ id: step.id, bounds, sourceIds: [step.id], role: 'step' });
      readingOrder.push(step.id);
      icons.push({
        iconId: stepIcons[step.id] ?? DEFAULT_STEP_ICON_ID,
        bounds: { x: rightX + 6, y: rightY + 9, width: 16, height: 16 },
        color: accent,
      });
      textRuns.push({
        text: `${idx + 1}. ${truncate(step.title, 34)}`,
        position: { x: rightX + 28, y: rightY + 22 },
        fontSize: 10.5,
        fontWeight: 600,
        color: THEME_COLORS.inkPrimary,
        maxWidth: colWidth - 34,
      });
      rightY += 44;
    });
  } else if (format === 'flowchart') {
    const cols = project.settings.orientation === 'landscape' ? 3 : 2;
    const colGap = 18;
    const rowGap = 24;
    const boxW = (contentWidth - colGap * (cols - 1)) / cols;
    const boxH = 58;
    const centers = new Map<string, { x: number; y: number; bounds: Rect }>();

    outline.steps.forEach((step, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = MARGIN_PT + col * (boxW + colGap);
      const y = bodyTop + row * (boxH + rowGap);
      if (y + boxH > bodyBottom) return;

      const bounds: Rect = { x, y, width: boxW, height: boxH };
      centers.set(step.id, { x: x + boxW / 2, y: y + boxH / 2, bounds });
      nodes.push({ id: step.id, bounds, sourceIds: [step.id], role: 'step' });
      readingOrder.push(step.id);

      icons.push({
        iconId: stepIcons[step.id] ?? DEFAULT_STEP_ICON_ID,
        bounds: { x: x + 8, y: y + 10, width: 16, height: 16 },
        color: accent,
      });
      textRuns.push({
        text: `${idx + 1}. ${truncate(step.title, 30)}`,
        position: { x: x + 30, y: y + 22 },
        fontSize: 11,
        fontWeight: 700,
        color: THEME_COLORS.inkPrimary,
        maxWidth: boxW - 38,
      });
      textRuns.push({
        text: truncate(step.caption, 48),
        position: { x: x + 10, y: y + 42 },
        fontSize: 10,
        fontWeight: 400,
        color: THEME_COLORS.inkSecondary,
        maxWidth: boxW - 20,
      });
    });

    for (const edge of outline.edges) {
      const from = centers.get(edge.from);
      const to = centers.get(edge.to);
      if (!from || !to) continue;
      paths.push({
        points: [
          { x: from.x, y: from.bounds.y + from.bounds.height },
          { x: to.x, y: to.bounds.y },
        ],
        color: edge.kind === 'condition' ? THEME_COLORS.warningBorder : accent,
        width: edge.kind === 'condition' ? 2 : 1.75,
        dashed: edge.kind === 'condition',
      });
      if (edge.kind === 'condition' && edge.label) {
        textRuns.push({
          text: truncate(edge.label, 32),
          position: { x: (from.x + to.x) / 2 - 40, y: (from.y + to.y) / 2 },
          fontSize: 10,
          fontWeight: 600,
          color: THEME_COLORS.warningInk,
          maxWidth: 140,
        });
      }
    }
  } else {
    // 'infographic' and 'steps'
    const isInfographic = format === 'infographic';
    const cols = isInfographic && project.settings.orientation === 'landscape' ? 2 : 1;
    const colGap = 14;
    const boxW = (contentWidth - colGap * (cols - 1)) / cols;
    const boxH = isInfographic ? 50 : 58;
    const rowGap = 10;
    let maxUsedY = bodyTop;

    outline.steps.forEach((step, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = MARGIN_PT + col * (boxW + colGap);
      const y = bodyTop + row * (boxH + rowGap);
      if (y + boxH > bodyBottom - 56) return;
      maxUsedY = Math.max(maxUsedY, y + boxH);

      const bounds: Rect = { x, y, width: boxW, height: boxH };
      nodes.push({ id: step.id, bounds, sourceIds: [step.id], role: 'step' });
      readingOrder.push(step.id);

      icons.push({
        iconId: stepIcons[step.id] ?? DEFAULT_STEP_ICON_ID,
        bounds: { x: x + 10, y: y + 14, width: 18, height: 18 },
        color: accent,
      });
      textRuns.push({
        text: `${idx + 1}. ${truncate(step.title, 48)}`,
        position: { x: x + 36, y: y + 20 },
        fontSize: 11.5,
        fontWeight: 700,
        color: THEME_COLORS.inkPrimary,
        maxWidth: boxW - 44,
      });
      textRuns.push({
        text: truncate(step.caption, 86),
        position: { x: x + 36, y: y + 38 },
        fontSize: 10,
        fontWeight: 400,
        color: THEME_COLORS.inkSecondary,
        maxWidth: boxW - 44,
      });
    });

    if (outline.warnings.length > 0 && maxUsedY + 46 <= bodyBottom) {
      const warnY = maxUsedY + 12;
      const warnBounds: Rect = { x: MARGIN_PT, y: warnY, width: contentWidth, height: 38 };
      nodes.push({
        id: outline.warnings[0].id,
        bounds: warnBounds,
        sourceIds: outline.warnings.map((w) => w.id),
        role: 'warning',
      });
      readingOrder.push(outline.warnings[0].id);
      icons.push({
        iconId: 'warning',
        bounds: { x: MARGIN_PT + 10, y: warnY + 10, width: 18, height: 18 },
        color: THEME_COLORS.warningInk,
      });
      textRuns.push({
        text: `CAUTION: ${truncate(outline.warnings[0].text, 88)}`,
        position: { x: MARGIN_PT + 34, y: warnY + 23 },
        fontSize: 10.5,
        fontWeight: 700,
        color: THEME_COLORS.warningInk,
        maxWidth: contentWidth - 44,
      });
    }
  }

  if (outline.steps.length > nodes.filter((n) => n.role === 'step').length) {
    diagnostics.push({
      severity: 'info',
      code: 'dense',
      message: 'Some steps did not fit on one page. Switch to Landscape or Steps format for more room.',
      sourceIds: [],
    });
  }

  const page: PageScene = {
    width,
    height,
    background: THEME_COLORS.paperWhite,
    textRuns,
    paths,
    icons,
    nodes,
    readingOrder,
    diagnostics,
  };

  return {
    projectId: project.id,
    revision: project.revision,
    format,
    pages: [page],
  };
}

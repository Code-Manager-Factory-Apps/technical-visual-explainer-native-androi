import type { ExplainerFormat, ProjectId } from './project';

export interface Point { readonly x: number; readonly y: number }
export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface TextRun {
  readonly text: string;
  readonly position: Point;
  readonly fontSize: number;
  readonly fontWeight: 400 | 500 | 600 | 700;
  readonly color: string;
  readonly maxWidth: number;
}
export interface ScenePath { readonly points: readonly Point[]; readonly color: string; readonly width: number; readonly dashed?: boolean }
export interface SceneIcon { readonly iconId: string; readonly bounds: Rect; readonly color: string }
export interface SceneNode {
  readonly id: string;
  readonly bounds: Rect;
  readonly sourceIds: readonly string[];
  readonly role: 'title' | 'step' | 'term' | 'warning' | 'quantity' | 'section';
}
export interface PageScene {
  readonly width: number;
  readonly height: number;
  readonly background: string;
  readonly textRuns: readonly TextRun[];
  readonly paths: readonly ScenePath[];
  readonly icons: readonly SceneIcon[];
  readonly nodes: readonly SceneNode[];
  readonly readingOrder: readonly string[];
  readonly diagnostics: readonly SceneDiagnostic[];
}
export interface SceneDiagnostic {
  readonly severity: 'info' | 'warning' | 'error';
  readonly code: 'overflow' | 'collision' | 'low-contrast' | 'missing-glyph' | 'dense';
  readonly message: string;
  readonly sourceIds: readonly string[];
}
export interface ExplainerScene {
  readonly projectId: ProjectId;
  readonly revision: number;
  readonly format: ExplainerFormat;
  readonly pages: readonly PageScene[];
}

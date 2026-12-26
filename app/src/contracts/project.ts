export type ProjectId = string;
export type SourceKind = 'plain-text' | 'markdown' | 'pdf-text';
export type ExplainerFormat = 'infographic' | 'flowchart' | 'steps' | 'cheat-sheet';
export type PageOrientation = 'portrait' | 'landscape';

export interface SourceDocument {
  readonly text: string;
  readonly kind: SourceKind;
  /** Character offsets at source page boundaries, in reading order. */
  readonly pageOffsets: readonly number[];
  readonly fileName?: string;
}

export interface SourceSpan {
  readonly start: number;
  readonly end: number;
}

export interface OutlineStep {
  readonly id: string;
  readonly title: string;
  readonly caption: string;
  readonly sourceSpan?: SourceSpan;
}

export interface OutlineTerm {
  readonly id: string;
  readonly term: string;
  readonly definition: string;
  readonly sourceSpan?: SourceSpan;
}

export interface OutlineWarning {
  readonly id: string;
  readonly text: string;
  readonly sourceSpan?: SourceSpan;
}

export interface OutlineEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly kind: 'sequence' | 'condition';
}

export interface OutlineSection {
  readonly id: string;
  readonly heading: string;
  readonly stepIds: readonly string[];
}

export interface Outline {
  readonly title: string;
  readonly sections: readonly OutlineSection[];
  readonly steps: readonly OutlineStep[];
  readonly terms: readonly OutlineTerm[];
  readonly quantities: readonly string[];
  readonly warnings: readonly OutlineWarning[];
  readonly edges: readonly OutlineEdge[];
}

export interface PresentationSettings {
  readonly format: ExplainerFormat;
  readonly orientation: PageOrientation;
  readonly accent: string;
  readonly pageSize: 'A4' | 'Letter';
}

export interface Project {
  readonly schemaVersion: 1;
  readonly id: ProjectId;
  readonly revision: number;
  readonly title: string;
  readonly source: SourceDocument;
  readonly outline: Outline;
  readonly settings: PresentationSettings;
  readonly updatedAt: string;
}

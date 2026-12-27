import type { SourceDocument, SourceKind } from '../contracts/project.ts';

export type IntakeErrorCode =
  | 'empty'
  | 'scanned'
  | 'locked'
  | 'malformed'
  | 'oversized'
  | 'unsupported';

export type IntakeWarningCode = 'uncertain-reading-order' | 'page-limit-note';

export interface IntakeWarning {
  readonly code: IntakeWarningCode;
  readonly message: string;
}

export interface IntakeSuccess {
  readonly ok: true;
  readonly document: SourceDocument;
  readonly warnings: readonly IntakeWarning[];
  readonly uncertainOrder: boolean;
}

export interface IntakeFailure {
  readonly ok: false;
  readonly code: IntakeErrorCode;
  readonly message: string;
  readonly actionHint: string;
}

export type IntakeResult = IntakeSuccess | IntakeFailure;

export interface IntakeLimits {
  /** Maximum accepted character count for text, markdown, and extracted PDF text. */
  readonly maxTextChars: number;
  /** Maximum accepted raw byte size for binary PDF files. */
  readonly maxPdfBytes: number;
  /** Maximum accepted page count for PDF documents. */
  readonly maxPdfPages: number;
}

export const DEFAULT_INTAKE_LIMITS: IntakeLimits = {
  maxTextChars: 512_000,
  maxPdfBytes: 20 * 1024 * 1024,
  maxPdfPages: 50,
};

export interface IntakeSessionState {
  readonly originalDocument: SourceDocument | null;
  readonly currentDocument: SourceDocument | null;
  readonly isEdited: boolean;
  readonly uncertainOrder: boolean;
  readonly warnings: readonly IntakeWarning[];
  readonly error: IntakeFailure | null;
}

export interface RawDocumentInput {
  readonly name?: string;
  readonly mimeType?: string;
  readonly text?: string;
  readonly bytes?: Uint8Array;
  readonly kindHint?: SourceKind;
}

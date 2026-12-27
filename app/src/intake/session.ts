import type { SourceDocument } from '../contracts/project.ts';
import { normalizeTextPages } from './text-intake.ts';
import type { IntakeFailure, IntakeResult, IntakeSessionState } from './types.ts';

export function createInitialIntakeState(): IntakeSessionState {
  return {
    originalDocument: null,
    currentDocument: null,
    isEdited: false,
    uncertainOrder: false,
    warnings: [],
    error: null,
  };
}

/**
 * Applies an intake result to the session state.
 * Failed intakes (empty, scanned, locked, malformed, oversized, unsupported)
 * record actionable feedback in `error` without replacing existing good content.
 */
export function applyIntakeResult(
  state: IntakeSessionState,
  result: IntakeResult,
): IntakeSessionState {
  if (!result.ok) {
    return {
      ...state,
      error: result,
    };
  }

  return {
    originalDocument: result.document,
    currentDocument: result.document,
    isEdited: false,
    uncertainOrder: result.uncertainOrder,
    warnings: result.warnings,
    error: null,
  };
}

function clampPageOffsets(
  previousOffsets: readonly number[],
  nextTextLength: number,
): readonly number[] {
  if (nextTextLength === 0) return [];
  if (previousOffsets.length <= 1) return [0];
  const valid = previousOffsets.filter((offset) => offset >= 0 && offset < nextTextLength);
  if (valid.length === 0 || valid[0] !== 0) {
    return [0, ...valid.filter((offset) => offset > 0)];
  }
  return valid;
}

/**
 * Updates the editable extracted text while keeping `originalDocument` intact.
 */
export function updateExtractedText(
  state: IntakeSessionState,
  nextText: string,
): IntakeSessionState {
  const normalizedInput = nextText.replace(/\r\n?/g, '\n');

  if (normalizedInput.trim().length === 0) {
    const emptyError: IntakeFailure = {
      ok: false,
      code: 'empty',
      message: 'Extracted text cannot be empty.',
      actionHint: state.originalDocument
        ? 'Restore the original text or paste new instructions.'
        : 'Paste instructions or open a document to begin.',
    };
    return {
      ...state,
      error: emptyError,
    };
  }

  if (!state.currentDocument) {
    const pages = normalizeTextPages(normalizedInput);
    const created: SourceDocument = {
      text: pages.text,
      kind: 'plain-text',
      pageOffsets: pages.pageOffsets,
    };
    return {
      originalDocument: created,
      currentDocument: created,
      isEdited: false,
      uncertainOrder: false,
      warnings: [],
      error: null,
    };
  }

  const pageOffsets = normalizedInput.includes('\f')
    ? normalizeTextPages(normalizedInput).pageOffsets
    : clampPageOffsets(state.currentDocument.pageOffsets, normalizedInput.length);

  const text = normalizedInput.includes('\f')
    ? normalizeTextPages(normalizedInput).text
    : normalizedInput;

  const updated: SourceDocument = {
    ...state.currentDocument,
    text,
    pageOffsets,
  };

  return {
    ...state,
    currentDocument: updated,
    isEdited: state.originalDocument ? updated.text !== state.originalDocument.text : true,
    error: null,
  };
}

/**
 * Restores `currentDocument` to the untouched `originalDocument`.
 */
export function restoreOriginalDocument(state: IntakeSessionState): IntakeSessionState {
  if (!state.originalDocument) return state;
  return {
    ...state,
    currentDocument: state.originalDocument,
    isEdited: false,
    error: null,
  };
}

export function clearIntakeError(state: IntakeSessionState): IntakeSessionState {
  if (!state.error) return state;
  return {
    ...state,
    error: null,
  };
}

import type { SourceDocument } from '../contracts/project.ts';
import { ingestBrowserFile, ingestDocument, loadRouterSample } from './intake-pipeline.ts';
import {
  applyIntakeResult,
  clearIntakeError,
  createInitialIntakeState,
  restoreOriginalDocument,
  updateExtractedText,
} from './session.ts';
import type { IntakeSessionState } from './types.ts';

export interface IntakeViewOptions {
  readonly onDocumentChange?: (doc: SourceDocument | null, state: IntakeSessionState) => void;
  readonly onDecodeRequested?: (doc: SourceDocument) => void;
  readonly initialState?: IntakeSessionState;
}

export interface IntakeViewHandle {
  readonly element: HTMLElement;
  getState(): IntakeSessionState;
  loadSample(): void;
  destroy(): void;
}

function formatKindLabel(doc: SourceDocument): string {
  switch (doc.kind) {
    case 'markdown':
      return 'Markdown';
    case 'pdf-text':
      return 'PDF text';
    case 'plain-text':
      return 'Plain text';
  }
}

/**
 * Renders the self-contained source intake view (Paste, Open document, Try router setup)
 * with editable extracted text, page boundary summary, and non-destructive error feedback.
 */
export function createIntakeView(options: IntakeViewOptions = {}): IntakeViewHandle {
  let state = options.initialState ?? createInitialIntakeState();

  const root = document.createElement('section');
  root.className = 'intake-panel';
  root.setAttribute('aria-label', 'Source document intake');

  const disclosure = document.createElement('p');
  disclosure.className = 'intake-disclosure';
  disclosure.textContent =
    'This works from the text you give it. It adds no facts. Check the outline before printing.';

  const toolbar = document.createElement('div');
  toolbar.className = 'intake-toolbar';

  const pasteBtn = document.createElement('button');
  pasteBtn.type = 'button';
  pasteBtn.textContent = 'Paste';

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'secondary';
  openBtn.textContent = 'Open document';

  const sampleBtn = document.createElement('button');
  sampleBtn.type = 'button';
  sampleBtn.className = 'secondary';
  sampleBtn.textContent = 'Try router setup';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.txt,.md,.markdown,text/plain,text/markdown,.pdf,application/pdf';
  fileInput.hidden = true;
  fileInput.setAttribute('aria-hidden', 'true');

  toolbar.append(pasteBtn, openBtn, sampleBtn, fileInput);

  const feedbackBox = document.createElement('div');
  feedbackBox.className = 'intake-feedback';
  feedbackBox.setAttribute('role', 'alert');
  feedbackBox.hidden = true;

  const warningBox = document.createElement('div');
  warningBox.className = 'intake-warning';
  warningBox.setAttribute('role', 'status');
  warningBox.hidden = true;

  const metaBar = document.createElement('div');
  metaBar.className = 'intake-meta';

  const editorLabel = document.createElement('label');
  editorLabel.className = 'intake-editor-label';
  editorLabel.textContent = 'Extracted text (editable)';

  const editor = document.createElement('textarea');
  editor.className = 'intake-editor';
  editor.rows = 14;
  editor.placeholder =
    'Paste technical instructions here, open a TXT/Markdown/PDF file, or try the router setup sample.';
  editor.setAttribute('aria-label', 'Extracted source text');
  editorLabel.append(editor);

  const footer = document.createElement('div');
  footer.className = 'intake-footer';

  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'secondary';
  restoreBtn.textContent = 'Restore original text';
  restoreBtn.hidden = true;

  const decodeBtn = document.createElement('button');
  decodeBtn.type = 'button';
  decodeBtn.textContent = 'Build outline';
  decodeBtn.hidden = !options.onDecodeRequested;

  footer.append(restoreBtn, decodeBtn);
  root.append(disclosure, toolbar, feedbackBox, warningBox, metaBar, editorLabel, footer);

  const render = (): void => {
    const doc = state.currentDocument;

    if (doc && editor.value !== doc.text) {
      editor.value = doc.text;
    } else if (!doc && editor.value !== '' && !state.error) {
      editor.value = '';
    }

    if (state.error) {
      feedbackBox.hidden = false;
      feedbackBox.textContent = `${state.error.message} ${state.error.actionHint}`;
    } else {
      feedbackBox.hidden = true;
      feedbackBox.textContent = '';
    }

    if (state.warnings.length > 0) {
      warningBox.hidden = false;
      warningBox.textContent = state.warnings.map((w) => w.message).join(' ');
    } else {
      warningBox.hidden = true;
      warningBox.textContent = '';
    }

    if (doc) {
      const pageCount = Math.max(1, doc.pageOffsets.length);
      const sourceName = doc.fileName ? `${doc.fileName} · ` : '';
      const editedTag = state.isEdited ? ' · Edited' : '';
      metaBar.textContent = `${sourceName}${formatKindLabel(doc)} · ${pageCount} ${
        pageCount === 1 ? 'page' : 'pages'
      } · ${doc.text.length.toLocaleString()} chars${editedTag}`;
    } else {
      metaBar.textContent = 'No document loaded yet.';
    }

    restoreBtn.hidden = !state.isEdited;
    decodeBtn.disabled = !doc;
  };

  const commitState = (next: IntakeSessionState): void => {
    const prevDoc = state.currentDocument;
    state = next;
    render();
    if (next.currentDocument !== prevDoc || next.isEdited) {
      options.onDocumentChange?.(next.currentDocument, next);
    }
  };

  pasteBtn.addEventListener('click', async () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        const pasted = await navigator.clipboard.readText();
        const result = await ingestDocument({ text: pasted, kindHint: 'plain-text' });
        commitState(applyIntakeResult(state, result));
        return;
      } catch {
        // Clipboard permission denied or unavailable; focus editor for manual paste.
      }
    }
    commitState(clearIntakeError(state));
    editor.focus();
  });

  openBtn.addEventListener('click', () => {
    fileInput.value = '';
    fileInput.click();
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    metaBar.textContent = `Reading ${file.name}…`;
    const result = await ingestBrowserFile(file);
    commitState(applyIntakeResult(state, result));
  });

  sampleBtn.addEventListener('click', () => {
    commitState(applyIntakeResult(state, loadRouterSample()));
  });

  editor.addEventListener('input', () => {
    commitState(updateExtractedText(state, editor.value));
  });

  restoreBtn.addEventListener('click', () => {
    commitState(restoreOriginalDocument(state));
  });

  decodeBtn.addEventListener('click', () => {
    if (state.currentDocument) {
      options.onDecodeRequested?.(state.currentDocument);
    }
  });

  render();

  return {
    element: root,
    getState: () => state,
    loadSample: () => {
      commitState(applyIntakeResult(state, loadRouterSample()));
    },
    destroy: () => {
      root.remove();
    },
  };
}

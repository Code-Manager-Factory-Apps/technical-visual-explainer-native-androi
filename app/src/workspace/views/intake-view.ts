import type { DocumentPort } from '../../contracts/platform';
import type { SourceDocument } from '../../contracts/project';
import { createIconElement } from '../../theme';

export interface IntakeViewProps {
  readonly documents: DocumentPort;
  readonly currentSource: SourceDocument | null;
  readonly onSubmitSource: (source: SourceDocument) => void;
  readonly onLoadSample: () => void;
}

export function renderIntakeView(props: IntakeViewProps): HTMLElement {
  const container = document.createElement('section');
  container.className = 'ws-page-container';
  container.setAttribute('aria-label', 'Intake');

  const card = document.createElement('div');
  card.className = 'ws-card';

  const heading = document.createElement('h1');
  heading.className = 'ws-heading';
  heading.textContent = 'Turn dense instructions into a clear visual.';

  const intro = document.createElement('p');
  intro.className = 'ws-muted';
  intro.textContent =
    'Paste technical steps, open a text or markdown document, or try the built-in router setup guide. Everything runs offline on your device.';

  const label = document.createElement('label');
  label.className = 'ws-control-label';
  label.htmlFor = 'ws-intake-textarea';
  label.textContent = 'Source text';

  const textarea = document.createElement('textarea');
  textarea.id = 'ws-intake-textarea';
  textarea.className = 'ws-textarea';
  textarea.placeholder = 'Paste numbered steps, warnings, and definitions here…';
  textarea.value = props.currentSource?.text ?? '';

  const stats = document.createElement('p');
  stats.className = 'ws-muted';
  const updateStats = (text: string, fileName?: string) => {
    const pages = Math.max(1, Math.ceil(text.length / 2200));
    const prefix = fileName ? `${fileName} · ` : '';
    stats.textContent = text.trim()
      ? `${prefix}${text.length} characters · ~${pages} ${pages === 1 ? 'page' : 'pages'} read`
      : 'No text entered yet.';
  };
  updateStats(textarea.value, props.currentSource?.fileName);

  let activeKind: SourceDocument['kind'] = props.currentSource?.kind ?? 'plain-text';
  let activeFileName = props.currentSource?.fileName;

  textarea.addEventListener('input', () => {
    updateStats(textarea.value, activeFileName);
  });

  const actions = document.createElement('div');
  actions.className = 'ws-actions-row';

  const generateBtn = document.createElement('button');
  generateBtn.type = 'button';
  generateBtn.className = 'ws-btn ws-btn-primary';
  generateBtn.append(createIconElement('layers', { size: 18 }), document.createTextNode('Decode & open studio'));
  generateBtn.addEventListener('click', () => {
    const text = textarea.value.trim();
    if (!text) {
      stats.textContent = 'Paste some text or choose "Try router setup" first.';
      textarea.focus();
      return;
    }
    props.onSubmitSource({
      text,
      kind: activeKind,
      pageOffsets: [0],
      fileName: activeFileName,
    });
  });

  const sampleBtn = document.createElement('button');
  sampleBtn.type = 'button';
  sampleBtn.className = 'ws-btn ws-btn-secondary';
  sampleBtn.append(createIconElement('router', { size: 18 }), document.createTextNode('Try router setup'));
  sampleBtn.addEventListener('click', () => {
    props.onLoadSample();
  });

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'ws-btn ws-btn-secondary';
  openBtn.append(createIconElement('document', { size: 18 }), document.createTextNode('Open document'));
  openBtn.addEventListener('click', async () => {
    const picked = await props.documents.pickTextDocument();
    if (!picked) {
      stats.textContent = 'No document selected.';
      return;
    }
    textarea.value = picked.text;
    activeFileName = picked.name;
    activeKind = picked.name.endsWith('.md') ? 'markdown' : picked.name.endsWith('.pdf') ? 'pdf-text' : 'plain-text';
    updateStats(picked.text, picked.name);
  });

  actions.append(generateBtn, sampleBtn, openBtn);
  card.append(heading, intro, label, textarea, stats, actions);
  container.append(card);
  return container;
}

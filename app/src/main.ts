import './style.css';
import { composePlatform } from './runtime/compose';
import { registerOfflineWorker } from './runtime/service-worker';

async function start(): Promise<void> {
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) throw new Error('Application root is missing.');
  const ports = await composePlatform();
  const count = (await ports.projects.list()).length;
  root.textContent = '';
  const shell = document.createElement('section');
  shell.className = 'welcome';
  const eyebrow = document.createElement('p');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = 'FIELDNOTES · VISUAL EXPLAINER';
  const heading = document.createElement('h1');
  heading.textContent = 'Make the instructions make sense.';
  const description = document.createElement('p');
  description.className = 'intro';
  description.textContent = 'Paste technical text and shape it into a clear guide you can use and share.';
  const note = document.createElement('p');
  note.className = 'honesty';
  note.textContent = 'This works from the text you give it. It adds no facts. Check the outline before printing.';
  const status = document.createElement('p');
  status.className = 'runtime';
  status.textContent = `${ports.runtime === 'browser' ? 'Browser' : 'Native'} mode · ${count} saved ${count === 1 ? 'guide' : 'guides'}`;
  const controls = document.createElement('div');
  controls.className = 'actions';
  const paste = document.createElement('button');
  paste.type = 'button';
  paste.textContent = 'Paste text';
  paste.addEventListener('click', () => {
    const input = document.createElement('textarea');
    input.setAttribute('aria-label', 'Technical text');
    input.placeholder = 'Paste your instructions here';
    root.replaceChildren(eyebrow, heading, input);
    input.focus();
  });
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'secondary';
  open.textContent = 'Open document';
  open.addEventListener('click', async () => {
    const selected = await ports.documents.pickTextDocument();
    status.textContent = selected ? `Opened ${selected.name} · ${selected.text.length} characters` : 'No document selected.';
  });
  controls.append(paste, open);
  shell.append(eyebrow, heading, description, note, controls, status);
  root.append(shell);
}

registerOfflineWorker();
void start().catch((error: unknown) => {
  const root = document.querySelector<HTMLElement>('#app');
  if (root) root.textContent = error instanceof Error ? error.message : 'Unable to start the app.';
});

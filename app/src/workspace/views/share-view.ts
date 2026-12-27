import type { Project } from '../../contracts/project';
import { createIconElement } from '../../theme';
import type { ShareSessionState } from '../types';

export interface ShareViewProps {
  readonly shareState: ShareSessionState;
  readonly activeProject: Project | null;
  readonly onToggleIncludeSource: (include: boolean) => void;
  readonly onPairWithCode: (code: string) => void;
  readonly onUnpairDevice: (deviceId: string) => void;
  readonly onShareSelected: () => void;
}

export function renderShareView(props: ShareViewProps): HTMLElement {
  const container = document.createElement('section');
  container.className = 'ws-page-container';
  container.setAttribute('aria-label', 'Peer-to-peer sharing');

  const card = document.createElement('div');
  card.className = 'ws-card';

  const heading = document.createElement('h1');
  heading.className = 'ws-heading';
  heading.textContent = 'Share nearby (no server)';

  const intro = document.createElement('p');
  intro.className = 'ws-muted';
  intro.textContent =
    'Exchange a room code or pair directly with a nearby device. No account or cloud server is used.';

  const codeBox = document.createElement('div');
  codeBox.className = 'ws-alert-banner';
  codeBox.style.borderStyle = 'solid';
  codeBox.style.borderColor = 'var(--ws-accent)';
  codeBox.style.background = 'var(--ws-accent-soft)';
  codeBox.style.color = 'var(--ws-ink)';
  const codeLabel = document.createElement('strong');
  codeLabel.textContent = `Your room code: ${props.shareState.roomCode}`;
  codeBox.append(codeLabel);

  const pairRow = document.createElement('div');
  pairRow.className = 'ws-actions-row';
  const codeInput = document.createElement('input');
  codeInput.type = 'text';
  codeInput.className = 'ws-input';
  codeInput.style.flex = '1';
  codeInput.placeholder = 'Enter peer room code (e.g. FN-4829)';
  codeInput.setAttribute('aria-label', 'Peer room code');

  const pairBtn = document.createElement('button');
  pairBtn.type = 'button';
  pairBtn.className = 'ws-btn ws-btn-primary';
  pairBtn.append(createIconElement('wifi', { size: 18 }), document.createTextNode('Pair device'));
  pairBtn.addEventListener('click', () => {
    const val = codeInput.value.trim();
    if (val) props.onPairWithCode(val);
  });
  pairRow.append(codeInput, pairBtn);

  const sourceToggleLabel = document.createElement('label');
  sourceToggleLabel.style.display = 'flex';
  sourceToggleLabel.style.alignItems = 'center';
  sourceToggleLabel.style.gap = '0.5rem';
  sourceToggleLabel.style.marginTop = '0.85rem';
  const sourceCheckbox = document.createElement('input');
  sourceCheckbox.type = 'checkbox';
  sourceCheckbox.checked = props.shareState.includeSource;
  sourceCheckbox.addEventListener('change', () => props.onToggleIncludeSource(sourceCheckbox.checked));
  sourceToggleLabel.append(
    sourceCheckbox,
    document.createTextNode('Include original pasted source text (omitted by default)'),
  );

  const sendRow = document.createElement('div');
  sendRow.className = 'ws-actions-row';
  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'ws-btn ws-btn-secondary';
  sendBtn.disabled = !props.activeProject || props.shareState.pairedDevices.length === 0;
  sendBtn.textContent = props.activeProject
    ? `Send "${props.activeProject.title}" to paired devices`
    : 'Open a guide in Studio to share';
  sendBtn.addEventListener('click', () => props.onShareSelected());
  sendRow.append(sendBtn);

  const status = document.createElement('p');
  status.className = 'ws-muted';
  status.textContent = props.shareState.statusMessage;

  card.append(heading, intro, codeBox, pairRow, sourceToggleLabel, sendRow, status);
  container.append(card);

  // Paired devices list
  const devicesCard = document.createElement('div');
  devicesCard.className = 'ws-card';
  const devicesTitle = document.createElement('h2');
  devicesTitle.className = 'ws-subheading';
  devicesTitle.textContent = `Paired devices (${props.shareState.pairedDevices.length})`;
  devicesCard.append(devicesTitle);

  if (props.shareState.pairedDevices.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'ws-muted';
    empty.textContent = 'No paired devices yet.';
    devicesCard.append(empty);
  } else {
    for (const device of props.shareState.pairedDevices) {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.gap = '0.5rem';
      row.style.padding = '0.5rem 0';
      row.style.borderTop = '1px solid var(--ws-border)';

      const info = document.createElement('span');
      info.textContent = `${device.name} (${device.transport.toUpperCase()})`;

      const unpairBtn = document.createElement('button');
      unpairBtn.type = 'button';
      unpairBtn.className = 'ws-btn ws-btn-danger';
      unpairBtn.textContent = 'Unpair';
      unpairBtn.addEventListener('click', () => props.onUnpairDevice(device.id));

      row.append(info, unpairBtn);
      devicesCard.append(row);
    }
  }

  container.append(devicesCard);
  return container;
}

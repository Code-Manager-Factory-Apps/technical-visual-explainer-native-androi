import type { Project } from '../../contracts/project.ts';
import type { InviteTicket, PeerIdentity, ShareScope } from '../../replication/types.ts';

export interface InvitationViewProps {
  readonly localIdentity: PeerIdentity;
  readonly activeInvite: { readonly ticket: InviteTicket; readonly uri: string } | null;
  readonly availableProjects: readonly Project[];
  readonly selectedProjectId: string | null;
  readonly statusMessage?: string;
  readonly errorMessage?: string;
  readonly onCreateInvite: (directEndpoint?: string) => void;
  readonly onAcceptInvite: (params: {
    readonly uriOrJson: string;
    readonly shortCode?: string;
    readonly scope: ShareScope;
  }) => void;
}

export function renderInvitationView(props: InvitationViewProps): HTMLElement {
  const container = document.createElement('section');
  container.className = 'ws-page-container';
  container.setAttribute('aria-label', 'Device invitation and pairing');

  const createCard = document.createElement('div');
  createCard.className = 'ws-card';

  const heading = document.createElement('h1');
  heading.className = 'ws-heading';
  heading.textContent = 'Pair a nearby device (no server)';

  const identityNote = document.createElement('p');
  identityNote.className = 'ws-muted';
  identityNote.textContent = `This device: ${props.localIdentity.displayName} · Fingerprint: ${props.localIdentity.fingerprint}`;

  const endpointInput = document.createElement('input');
  endpointInput.type = 'text';
  endpointInput.className = 'ws-input';
  endpointInput.placeholder = 'Optional direct LAN endpoint (if discovery is blocked)';
  endpointInput.setAttribute('aria-label', 'Direct LAN endpoint');

  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.className = 'ws-btn ws-btn-primary';
  createBtn.textContent = 'Create expiring invite';
  createBtn.addEventListener('click', () => {
    const endpoint = endpointInput.value.trim();
    props.onCreateInvite(endpoint.length > 0 ? endpoint : undefined);
  });

  createCard.append(heading, identityNote, endpointInput, createBtn);

  if (props.activeInvite) {
    const inviteBox = document.createElement('div');
    inviteBox.className = 'ws-alert-banner';
    inviteBox.setAttribute('role', 'status');

    const codeLine = document.createElement('strong');
    codeLine.textContent = `Short code: ${props.activeInvite.ticket.shortCode ?? 'N/A'} (expires ${props.activeInvite.ticket.expiresAt})`;

    const uriArea = document.createElement('textarea');
    uriArea.className = 'ws-textarea';
    uriArea.readOnly = true;
    uriArea.rows = 3;
    uriArea.value = props.activeInvite.uri;
    uriArea.setAttribute('aria-label', 'Invitation QR URI payload');

    inviteBox.append(codeLine, uriArea);
    createCard.append(inviteBox);
  }

  // Accept incoming invite section
  const acceptCard = document.createElement('div');
  acceptCard.className = 'ws-card';

  const acceptHeading = document.createElement('h2');
  acceptHeading.className = 'ws-heading';
  acceptHeading.textContent = 'Accept an invitation';

  const uriInput = document.createElement('textarea');
  uriInput.className = 'ws-textarea';
  uriInput.rows = 3;
  uriInput.placeholder = 'Paste tve-pair:// invite URI or QR payload';
  uriInput.setAttribute('aria-label', 'Incoming invitation URI');

  const shortCodeInput = document.createElement('input');
  shortCodeInput.type = 'text';
  shortCodeInput.className = 'ws-input';
  shortCodeInput.placeholder = 'Enter 6-character short code (if required)';
  shortCodeInput.setAttribute('aria-label', 'Verification short code');

  // Scope selection (defaults to single selected project, source omitted)
  const scopeFieldset = document.createElement('fieldset');
  scopeFieldset.className = 'ws-fieldset';

  const scopeLegend = document.createElement('legend');
  scopeLegend.textContent = 'What to share with this device';
  scopeFieldset.append(scopeLegend);

  const projectRadioLabel = document.createElement('label');
  const projectRadio = document.createElement('input');
  projectRadio.type = 'radio';
  projectRadio.name = 'share-scope';
  projectRadio.value = 'project';
  projectRadio.checked = true;
  projectRadioLabel.append(projectRadio, document.createTextNode(' Selected explainer only (default)'));

  const libraryRadioLabel = document.createElement('label');
  const libraryRadio = document.createElement('input');
  libraryRadio.type = 'radio';
  libraryRadio.name = 'share-scope';
  libraryRadio.value = 'library';
  libraryRadioLabel.append(
    libraryRadio,
    document.createTextNode(
      ' Entire personal library (future explainers added to your library will also be shared)',
    ),
  );

  const projectSelect = document.createElement('select');
  projectSelect.className = 'ws-input';
  projectSelect.setAttribute('aria-label', 'Explainer to share');
  for (const project of props.availableProjects) {
    const opt = document.createElement('option');
    opt.value = project.id;
    opt.textContent = project.title;
    if (project.id === props.selectedProjectId) opt.selected = true;
    projectSelect.append(opt);
  }

  const includeSourceLabel = document.createElement('label');
  const includeSourceCheckbox = document.createElement('input');
  includeSourceCheckbox.type = 'checkbox';
  includeSourceCheckbox.checked = false;
  includeSourceLabel.append(
    includeSourceCheckbox,
    document.createTextNode(' Include original source text (unchecked keeps source text private)'),
  );

  scopeFieldset.append(projectRadioLabel, projectSelect, libraryRadioLabel, includeSourceLabel);

  const approveBtn = document.createElement('button');
  approveBtn.type = 'button';
  approveBtn.className = 'ws-btn ws-btn-primary';
  approveBtn.textContent = 'Verify fingerprint & approve pairing';
  approveBtn.addEventListener('click', () => {
    const includeSource = includeSourceCheckbox.checked;
    const scope: ShareScope = libraryRadio.checked
      ? { kind: 'library', includeSource }
      : {
          kind: 'project',
          projectId: projectSelect.value || props.selectedProjectId || '',
          includeSource,
        };
    props.onAcceptInvite({
      uriOrJson: uriInput.value,
      shortCode: shortCodeInput.value.trim() || undefined,
      scope,
    });
  });

  acceptCard.append(acceptHeading, uriInput, shortCodeInput, scopeFieldset, approveBtn);

  if (props.errorMessage) {
    const err = document.createElement('div');
    err.className = 'ws-alert-banner';
    err.setAttribute('role', 'alert');
    err.textContent = props.errorMessage;
    container.append(err);
  }

  if (props.statusMessage) {
    const status = document.createElement('div');
    status.className = 'ws-alert-banner';
    status.setAttribute('role', 'status');
    status.textContent = props.statusMessage;
    container.append(status);
  }

  container.append(createCard, acceptCard);
  return container;
}

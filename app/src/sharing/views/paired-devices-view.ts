import type { ConflictCopy, PeerGrant, PeerId, ShareScope } from '../../replication/types.ts';

export interface PairedDevicesViewProps {
  readonly peers: readonly PeerGrant[];
  readonly connectedPeerIds: readonly PeerId[];
  readonly conflicts: readonly ConflictCopy[];
  readonly pendingSendCount: number;
  readonly activeProjectId: string | null;
  readonly lastUnpairNotice?: string;
  readonly onUpdateScope: (peerId: PeerId, scope: ShareScope) => void;
  readonly onUnpair: (peerId: PeerId) => void;
  readonly onOpenConflict?: (conflictId: string) => void;
  readonly onDismissConflict?: (conflictId: string) => void;
}

export function renderPairedDevicesView(props: PairedDevicesViewProps): HTMLElement {
  const container = document.createElement('section');
  container.className = 'ws-page-container';
  container.setAttribute('aria-label', 'Paired devices and sync status');

  const card = document.createElement('div');
  card.className = 'ws-card';

  const heading = document.createElement('h1');
  heading.className = 'ws-heading';
  heading.textContent = 'Paired devices';

  const syncSummary = document.createElement('p');
  syncSummary.className = 'ws-muted';
  syncSummary.textContent = `Connected: ${props.connectedPeerIds.length} · Queued updates: ${props.pendingSendCount}`;

  card.append(heading, syncSummary);

  if (props.lastUnpairNotice) {
    const notice = document.createElement('div');
    notice.className = 'ws-alert-banner';
    notice.setAttribute('role', 'status');
    notice.textContent = props.lastUnpairNotice;
    card.append(notice);
  }

  if (props.peers.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'ws-muted';
    empty.textContent = 'No paired devices yet. Create or accept an invitation to share offline.';
    card.append(empty);
  } else {
    const list = document.createElement('ul');
    list.className = 'ws-list';

    for (const peer of props.peers) {
      const item = document.createElement('li');
      item.className = 'ws-list-item';

      const isConnected = props.connectedPeerIds.includes(peer.peerId);
      const title = document.createElement('strong');
      title.textContent = `${peer.peerName} (${isConnected ? 'Connected' : 'Offline'})`;

      const meta = document.createElement('div');
      meta.className = 'ws-muted';
      const scopeLabel =
        peer.scope.kind === 'library'
          ? 'Entire library (includes future additions)'
          : `Single explainer (${peer.scope.projectId})`;
      const sourceLabel = peer.scope.includeSource ? 'Source included' : 'Source private';
      meta.textContent = `Fingerprint: ${peer.fingerprint} · ${scopeLabel} · ${sourceLabel}`;

      const actions = document.createElement('div');
      actions.className = 'ws-actions-row';

      const toggleSourceBtn = document.createElement('button');
      toggleSourceBtn.type = 'button';
      toggleSourceBtn.className = 'ws-btn';
      toggleSourceBtn.textContent = peer.scope.includeSource ? 'Hide source text' : 'Include source text';
      toggleSourceBtn.addEventListener('click', () => {
        props.onUpdateScope(peer.peerId, {
          ...peer.scope,
          includeSource: !peer.scope.includeSource,
        });
      });

      const switchScopeBtn = document.createElement('button');
      switchScopeBtn.type = 'button';
      switchScopeBtn.className = 'ws-btn';
      switchScopeBtn.textContent =
        peer.scope.kind === 'library' ? 'Limit to current explainer' : 'Grant full library';
      switchScopeBtn.addEventListener('click', () => {
        if (peer.scope.kind === 'library') {
          if (!props.activeProjectId) return;
          props.onUpdateScope(peer.peerId, {
            kind: 'project',
            projectId: props.activeProjectId,
            includeSource: peer.scope.includeSource,
          });
        } else {
          props.onUpdateScope(peer.peerId, {
            kind: 'library',
            includeSource: peer.scope.includeSource,
          });
        }
      });

      const unpairBtn = document.createElement('button');
      unpairBtn.type = 'button';
      unpairBtn.className = 'ws-btn ws-btn-danger';
      unpairBtn.textContent = 'Unpair';
      unpairBtn.setAttribute('aria-label', `Unpair ${peer.peerName}`);
      unpairBtn.addEventListener('click', () => {
        props.onUnpair(peer.peerId);
      });

      actions.append(toggleSourceBtn, switchScopeBtn, unpairBtn);
      item.append(title, meta, actions);
      list.append(item);
    }

    card.append(list);
  }

  container.append(card);

  if (props.conflicts.length > 0) {
    const conflictCard = document.createElement('div');
    conflictCard.className = 'ws-card';

    const conflictHeading = document.createElement('h2');
    conflictHeading.className = 'ws-heading';
    conflictHeading.textContent = `Recoverable conflict copies (${props.conflicts.length})`;

    const conflictNote = document.createElement('p');
    conflictNote.className = 'ws-muted';
    conflictNote.textContent =
      'Concurrent edits from paired devices were preserved as labeled copies so no work was lost.';

    const conflictList = document.createElement('ul');
    conflictList.className = 'ws-list';

    for (const conflict of props.conflicts) {
      const li = document.createElement('li');
      li.className = 'ws-list-item';

      const label = document.createElement('strong');
      label.textContent = conflict.label;

      const actions = document.createElement('div');
      actions.className = 'ws-actions-row';

      if (props.onOpenConflict) {
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ws-btn';
        openBtn.textContent = 'Open copy';
        openBtn.addEventListener('click', () => props.onOpenConflict?.(conflict.id));
        actions.append(openBtn);
      }

      if (props.onDismissConflict) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'ws-btn';
        removeBtn.textContent = 'Delete copy';
        removeBtn.addEventListener('click', () => props.onDismissConflict?.(conflict.id));
        actions.append(removeBtn);
      }

      li.append(label, actions);
      conflictList.append(li);
    }

    conflictCard.append(conflictHeading, conflictNote, conflictList);
    container.append(conflictCard);
  }

  return container;
}

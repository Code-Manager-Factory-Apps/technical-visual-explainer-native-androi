import type { Project, ProjectId, SourceDocument } from '../contracts/project';
import { createIconElement, findAccentPreset } from '../theme';
import {
  addStep,
  createEditStateFromProject,
  createProjectFromSource,
  deleteStep,
  moveStep,
  renameProjectTitle,
  renameStep,
  repairBranch,
  setStepIcon,
  updateSettings,
} from './project-editor';
import { ROUTER_SAMPLE_DOCUMENT, decodeSourceToOutline } from './sample';
import { buildSceneFromProject } from './scene-builder';
import type {
  MobileStudioPane,
  ProjectEditState,
  ShareSessionState,
  WorkspaceOptions,
  WorkspaceView,
} from './types';
import { renderCanvasView } from './views/canvas-view';
import { renderInspectorView } from './views/inspector-view';
import { renderIntakeView } from './views/intake-view';
import { renderLibraryView } from './views/library-view';
import { renderOutlineView } from './views/outline-view';
import { renderShareView } from './views/share-view';

export interface WorkspaceController {
  getView(): WorkspaceView;
  setView(view: WorkspaceView): void;
  getEditState(): ProjectEditState | null;
  loadSample(): void;
  destroy(): void;
}

function generateRoomCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `FN-${num}`;
}

export function mountWorkspace(root: HTMLElement, options: WorkspaceOptions): WorkspaceController {
  const { ports, services } = options;
  const decodeFn = services?.decodeSource ?? decodeSourceToOutline;
  const buildSceneFn = services?.buildScene ?? buildSceneFromProject;

  let activeView: WorkspaceView = options.initialView ?? 'intake';
  let mobilePane: MobileStudioPane = 'outline';
  let mobileSheetOpen = false;
  let canvasZoom = 1;
  let editState: ProjectEditState | null = null;
  let savedProjects: readonly Project[] = [];
  let statusText = `${ports.runtime === 'browser' ? 'Browser' : 'Native'} mode · Offline ready`;

  let shareState: ShareSessionState = {
    roomCode: generateRoomCode(),
    includeSource: false,
    pairedDevices: [],
    lastSharedProjectTitle: null,
    statusMessage: 'Enter a peer room code to pair directly.',
  };

  const unsubscribe = ports.projects.subscribe((projects) => {
    savedProjects = projects;
    if (activeView === 'library') render();
  });

  void ports.projects
    .list()
    .then((projects) => {
      savedProjects = projects;
      if (activeView === 'library') render();
    })
    .catch(() => {
      if (editState) {
        editState = {
          ...editState,
          storageWarning: 'Local storage is unavailable. Keep a portable backup before closing.',
        };
      }
    });

  function applyAccentTokens(state: ProjectEditState | null): void {
    if (!state) return;
    const preset = findAccentPreset(state.project.settings.accent);
    root.style.setProperty('--ws-accent', preset.hex);
    root.style.setProperty('--ws-accent-ink', preset.contrastInk);
    root.style.setProperty('--ws-accent-soft', preset.softBg);
  }

  async function saveCurrentProject(): Promise<void> {
    if (!editState) return;
    try {
      await ports.projects.upsert(editState.project);
      editState = { ...editState, dirty: false, storageWarning: null };
      statusText = `Saved "${editState.project.title}" to library.`;
    } catch {
      editState = {
        ...editState,
        storageWarning: 'Unable to save to device storage. Use Download or Export backup.',
      };
      statusText = 'Save failed · unsaved edits remain in memory.';
    }
    render();
  }

  async function exportCurrentPage(mode: 'download' | 'share'): Promise<void> {
    if (!editState) return;
    const scene = buildSceneFn(editState.project, editState.stepIcons);
    const payload = JSON.stringify({ project: editState.project, scene }, null, 2);
    const file = {
      name: `${editState.project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'explainer'}.json`,
      mimeType: 'application/json',
      bytes: new TextEncoder().encode(payload),
    };
    if (mode === 'share') {
      const result = await ports.sharing.shareFile(file);
      statusText =
        result === 'shared'
          ? 'Shared via device share sheet.'
          : result === 'cancelled'
            ? 'Share cancelled.'
            : 'Share sheet unavailable here; downloaded instead.';
      if (result === 'unavailable') {
        await ports.exports.download(file);
      }
    } else {
      await ports.exports.download(file);
      statusText = `Downloaded ${file.name}.`;
    }
    render();
  }

  function loadSource(source: SourceDocument): void {
    editState = createProjectFromSource(source, decodeFn);
    activeView = 'studio';
    mobilePane = 'outline';
    mobileSheetOpen = false;
    statusText = `Decoded ${editState.project.outline.steps.length} steps (${editState.project.settings.format}).`;
    render();
  }

  function loadSample(): void {
    loadSource(ROUTER_SAMPLE_DOCUMENT);
  }

  function captureFocusMarker(): { ariaLabel: string | null; stepId: string | null } {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.contains(active)) {
      return { ariaLabel: null, stepId: null };
    }
    const stepCard = active.closest<HTMLElement>('[data-step-id]');
    return {
      ariaLabel: active.getAttribute('aria-label'),
      stepId: stepCard?.dataset.stepId ?? null,
    };
  }

  function restoreFocusMarker(marker: { ariaLabel: string | null; stepId: string | null }): void {
    if (marker.ariaLabel) {
      const byLabel = Array.from(root.querySelectorAll<HTMLElement>('[aria-label]')).find(
        (el) => el.getAttribute('aria-label') === marker.ariaLabel,
      );
      if (byLabel) {
        byLabel.focus();
        return;
      }
    }
    if (marker.stepId) {
      const byStep = root.querySelector<HTMLElement>(`[data-step-id="${marker.stepId}"]`);
      if (byStep) byStep.focus();
    }
  }

  function render(): void {
    const focusMarker = captureFocusMarker();
    applyAccentTokens(editState);

    const shell = document.createElement('div');
    shell.className = 'ws-shell';

    // Topbar
    const topbar = document.createElement('header');
    topbar.className = 'ws-topbar';

    const brand = document.createElement('div');
    brand.className = 'ws-brand';
    const badge = document.createElement('span');
    badge.className = 'ws-brand-badge';
    badge.append(createIconElement('layers', { size: 16 }));
    const brandText = document.createElement('span');
    brandText.textContent = 'Fieldnotes';
    brand.append(badge, brandText);

    const nav = document.createElement('nav');
    nav.className = 'ws-nav';
    nav.setAttribute('aria-label', 'Workspace sections');

    const navItems: ReadonlyArray<{ readonly id: WorkspaceView; readonly label: string; readonly disabled?: boolean }> = [
      { id: 'intake', label: 'Intake' },
      { id: 'studio', label: 'Studio', disabled: editState === null },
      { id: 'library', label: `Library (${savedProjects.length})` },
      { id: 'share', label: 'Share' },
    ];

    for (const item of navItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-nav-btn';
      btn.textContent = item.label;
      btn.disabled = Boolean(item.disabled);
      if (activeView === item.id) btn.setAttribute('aria-current', 'page');
      btn.addEventListener('click', () => {
        activeView = item.id;
        render();
      });
      nav.append(btn);
    }

    topbar.append(brand, nav);
    shell.append(topbar);

    // Honesty & status bar
    const honesty = document.createElement('div');
    honesty.className = 'ws-honesty-bar';
    const disclosure = document.createElement('span');
    disclosure.textContent = 'This works from the text you give it. It adds no facts. Check the outline before printing.';
    const status = document.createElement('span');
    status.setAttribute('aria-live', 'polite');
    status.textContent = statusText;
    honesty.append(disclosure, status);
    shell.append(honesty);

    const main = document.createElement('main');
    main.className = 'ws-main';

    if (activeView === 'intake') {
      main.append(
        renderIntakeView({
          documents: ports.documents,
          currentSource: editState?.project.source ?? null,
          onSubmitSource: loadSource,
          onLoadSample: loadSample,
        }),
      );
    } else if (activeView === 'library') {
      main.append(
        renderLibraryView({
          projects: savedProjects,
          activeProjectId: editState?.project.id ?? null,
          storageWarning: editState?.storageWarning ?? null,
          onOpenProject: (project) => {
            editState = createEditStateFromProject(project);
            activeView = 'studio';
            statusText = `Opened "${project.title}".`;
            render();
          },
          onDeleteProject: async (projectId: ProjectId) => {
            await ports.projects.remove(projectId);
            savedProjects = await ports.projects.list();
            statusText = 'Removed guide from library.';
            render();
          },
          onExportBackup: async () => {
            const bytes = await ports.projects.exportBundle();
            await ports.exports.download({
              name: 'fieldnotes-library-backup.json',
              mimeType: 'application/json',
              bytes,
            });
            statusText = 'Exported library backup.';
            render();
          },
          onNewGuide: () => {
            activeView = 'intake';
            render();
          },
        }),
      );
    } else if (activeView === 'share') {
      main.append(
        renderShareView({
          shareState,
          activeProject: editState?.project ?? null,
          onToggleIncludeSource: (includeSource) => {
            shareState = { ...shareState, includeSource };
            render();
          },
          onPairWithCode: (code) => {
            const id = `peer-${Date.now().toString(36)}`;
            shareState = {
              ...shareState,
              pairedDevices: [
                ...shareState.pairedDevices,
                { id, name: `Device (${code})`, pairedAt: new Date().toISOString(), transport: 'lan' },
              ],
              statusMessage: `Paired with ${code}.`,
            };
            render();
          },
          onUnpairDevice: (deviceId) => {
            shareState = {
              ...shareState,
              pairedDevices: shareState.pairedDevices.filter((d) => d.id !== deviceId),
              statusMessage: 'Unpaired device. Previously received copies remain on that device.',
            };
            render();
          },
          onShareSelected: () => {
            if (!editState) return;
            shareState = {
              ...shareState,
              lastSharedProjectTitle: editState.project.title,
              statusMessage: `Sent "${editState.project.title}" (${shareState.includeSource ? 'with source' : 'without source'}) to ${shareState.pairedDevices.length} device(s).`,
            };
            render();
          },
        }),
      );
    } else if (editState) {
      const currentState = editState;
      const scene = buildSceneFn(currentState.project, currentState.stepIcons);

      // Mobile tab switcher (hidden on desktop >= 960px)
      const mobileTabs = document.createElement('div');
      mobileTabs.className = 'ws-mobile-tabs';
      mobileTabs.setAttribute('role', 'tablist');
      const tabs: ReadonlyArray<{ readonly id: MobileStudioPane; readonly label: string }> = [
        { id: 'outline', label: 'Outline' },
        { id: 'canvas', label: 'Visual' },
        { id: 'inspector', label: 'Style' },
      ];
      for (const t of tabs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ws-mobile-tab';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(mobilePane === t.id));
        btn.textContent = t.label;
        btn.addEventListener('click', () => {
          mobilePane = t.id;
          mobileSheetOpen = false;
          render();
        });
        mobileTabs.append(btn);
      }
      main.append(mobileTabs);

      const studio = document.createElement('div');
      studio.className = 'ws-studio';

      const outlineEl = renderOutlineView({
        state: currentState,
        onRenameTitle: (title) => {
          editState = renameProjectTitle(currentState, title);
          render();
        },
        onSelectStep: (stepId, openInspector) => {
          editState = { ...currentState, selectedStepId: stepId };
          if (openInspector) mobileSheetOpen = true;
          render();
        },
        onRenameStep: (stepId, title, caption) => {
          editState = renameStep(currentState, stepId, title, caption);
          render();
        },
        onAddStep: (afterStepId) => {
          editState = addStep(currentState, afterStepId);
          render();
        },
        onDeleteStep: (stepId) => {
          editState = deleteStep(currentState, stepId);
          render();
        },
        onMoveStep: (stepId, direction) => {
          editState = moveStep(currentState, stepId, direction);
          render();
        },
        onRepairBranch: (edgeId, action) => {
          editState = repairBranch(currentState, edgeId, action);
          statusText = 'Branch repaired.';
          render();
        },
      });
      if (mobilePane !== 'outline') outlineEl.classList.add('ws-pane-hidden-mobile');

      const canvasEl = renderCanvasView({
        scene,
        activeFormat: currentState.project.settings.format,
        suggestedFormat: currentState.suggestedFormat,
        selectedStepId: currentState.selectedStepId,
        zoom: canvasZoom,
        onChangeFormat: (format) => {
          editState = updateSettings(currentState, { format });
          statusText = `Switched to ${format} without re-decoding.`;
          render();
        },
        onChangeZoom: (z) => {
          canvasZoom = z;
          render();
        },
        onSelectNode: (stepId) => {
          editState = { ...currentState, selectedStepId: stepId };
          render();
        },
        onExportPage: (mode) => {
          void exportCurrentPage(mode);
        },
      });
      if (mobilePane !== 'canvas') canvasEl.classList.add('ws-pane-hidden-mobile');

      const buildInspector = () =>
        renderInspectorView({
          state: currentState,
          onUpdateSettings: (patch) => {
            editState = updateSettings(currentState, patch);
            render();
          },
          onSetStepIcon: (stepId, iconId) => {
            editState = setStepIcon(currentState, stepId, iconId);
            render();
          },
          onSaveProject: () => {
            void saveCurrentProject();
          },
        });

      const inspectorEl = buildInspector();
      if (mobilePane !== 'inspector') inspectorEl.classList.add('ws-pane-hidden-mobile');

      studio.append(outlineEl, canvasEl, inspectorEl);
      main.append(studio);

      // Mobile sticky primary action bar
      const stickyBar = document.createElement('div');
      stickyBar.className = 'ws-sticky-bar';

      const togglePaneBtn = document.createElement('button');
      togglePaneBtn.type = 'button';
      togglePaneBtn.className = 'ws-btn ws-btn-primary';
      togglePaneBtn.style.flex = '1';
      togglePaneBtn.textContent = mobilePane === 'canvas' ? 'Edit outline' : 'Preview visual';
      togglePaneBtn.addEventListener('click', () => {
        mobilePane = mobilePane === 'canvas' ? 'outline' : 'canvas';
        mobileSheetOpen = false;
        render();
      });

      const sheetBtn = document.createElement('button');
      sheetBtn.type = 'button';
      sheetBtn.className = 'ws-btn ws-btn-secondary';
      sheetBtn.textContent = 'Style & icons';
      sheetBtn.addEventListener('click', () => {
        mobileSheetOpen = !mobileSheetOpen;
        render();
      });

      stickyBar.append(togglePaneBtn, sheetBtn);
      main.append(stickyBar);

      if (mobileSheetOpen) {
        const sheet = document.createElement('div');
        sheet.className = 'ws-bottom-sheet';
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-label', 'Style and icon editor');

        const sheetHeader = document.createElement('div');
        sheetHeader.className = 'ws-bottom-sheet-header';
        const sheetTitle = document.createElement('strong');
        sheetTitle.textContent = 'Style & step icon';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'ws-btn ws-btn-secondary';
        closeBtn.textContent = 'Done';
        closeBtn.addEventListener('click', () => {
          mobileSheetOpen = false;
          render();
        });
        sheetHeader.append(sheetTitle, closeBtn);
        sheet.append(sheetHeader, buildInspector());
        main.append(sheet);
      }
    }

    shell.append(main);
    root.replaceChildren(shell);
    restoreFocusMarker(focusMarker);
  }

  render();

  return {
    getView: () => activeView,
    setView: (view) => {
      activeView = view;
      render();
    },
    getEditState: () => editState,
    loadSample,
    destroy: () => {
      unsubscribe();
      root.replaceChildren();
    },
  };
}

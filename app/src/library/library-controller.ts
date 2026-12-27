import type { ProjectRepository, StorageAdapter } from '../contracts/platform.ts';
import type { Project, ProjectId } from '../contracts/project.ts';
import { buildPortableBundle, encodePortableBundle } from '../storage/bundle.ts';
import { StorageError } from '../storage/types.ts';
import type {
  LibraryFilter,
  LibraryListener,
  LibrarySortOrder,
  LibraryState,
  PreferenceStore,
} from './types.ts';

const ACTIVE_PROJECT_KEY = 'tve.library.activeProjectId.v1';

function createDefaultPreferenceStore(): PreferenceStore {
  return {
    getItem(key) {
      try {
        return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
          ? globalThis.localStorage.getItem(key)
          : null;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
          globalThis.localStorage.setItem(key, value);
        }
      } catch {
        // Non-fatal: preference persistence is best-effort.
      }
    },
    removeItem(key) {
      try {
        if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
          globalThis.localStorage.removeItem(key);
        }
      } catch {
        // Non-fatal.
      }
    },
  };
}

export function filterAndSortProjects(
  projects: readonly Project[],
  filter: LibraryFilter = {},
  sortOrder: LibrarySortOrder = 'updated-desc',
): Project[] {
  const query = (filter.query ?? '').trim().toLowerCase();
  const format = filter.format ?? 'all';

  const filtered = projects.filter((project) => {
    if (format !== 'all' && project.settings.format !== format) {
      return false;
    }
    if (!query) return true;
    if (project.title.toLowerCase().includes(query)) return true;
    if (project.outline.title.toLowerCase().includes(query)) return true;
    if (project.source.text.toLowerCase().includes(query)) return true;
    return project.outline.terms.some(
      (t) => t.term.toLowerCase().includes(query) || t.definition.toLowerCase().includes(query),
    );
  });

  return [...filtered].sort((a, b) => {
    if (sortOrder === 'title-asc') {
      return a.title.localeCompare(b.title) || b.updatedAt.localeCompare(a.updatedAt);
    }
    return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
  });
}

export interface LibraryControllerOptions {
  readonly adapter: StorageAdapter<Project>;
  readonly preferences?: PreferenceStore;
  readonly appId?: string;
}

/**
 * Coordinates the Personal Library over a swappable StorageAdapter<Project>.
 * Preserves unsaved edits in memory and enables portable backup export if
 * persistence fails or hits storage quota limits.
 */
export class LibraryController implements ProjectRepository {
  private readonly adapter: StorageAdapter<Project>;
  private readonly preferences: PreferenceStore;
  private readonly appId: string;
  private readonly listeners = new Set<LibraryListener>();
  private readonly unsavedProjects = new Map<ProjectId, Project>();
  private unsubscribeAdapter: (() => void) | null = null;

  private state: LibraryState;

  constructor(options: LibraryControllerOptions) {
    this.adapter = options.adapter;
    this.preferences = options.preferences ?? createDefaultPreferenceStore();
    this.appId = options.appId ?? 'technical-visual-explainer';
    this.state = {
      projects: [],
      activeProjectId: this.preferences.getItem(ACTIVE_PROJECT_KEY),
      unsavedProjectIds: new Set(),
      storageError: null,
      storageTier: this.adapter.tier,
      isLoading: false,
      lastRestoredAt: null,
    };

    this.unsubscribeAdapter = this.adapter.subscribe((persisted) => {
      this.syncMergedProjects(persisted);
    });
  }

  destroy(): void {
    if (this.unsubscribeAdapter) {
      this.unsubscribeAdapter();
      this.unsubscribeAdapter = null;
    }
    this.listeners.clear();
  }

  getState(): LibraryState {
    return this.state;
  }

  subscribe(listener: LibraryListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  watch(listener: (projects: readonly Project[]) => void): () => void {
    return this.subscribe((state) => listener(state.projects));
  }

  private emit(partial: Partial<LibraryState>): void {
    this.state = {
      ...this.state,
      ...partial,
      unsavedProjectIds: new Set(this.unsavedProjects.keys()),
    };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private mergeWithUnsaved(persisted: readonly Project[]): Project[] {
    const map = new Map<ProjectId, Project>();
    for (const project of persisted) {
      map.set(project.id, project);
    }
    for (const [id, unsaved] of this.unsavedProjects) {
      map.set(id, unsaved);
    }
    return filterAndSortProjects(Array.from(map.values()), {}, 'updated-desc');
  }

  private syncMergedProjects(persisted: readonly Project[]): void {
    this.emit({
      projects: this.mergeWithUnsaved(persisted),
    });
  }

  async restoreOnLaunch(): Promise<{
    readonly projects: readonly Project[];
    readonly activeProject: Project | null;
    readonly error: StorageError | null;
  }> {
    this.emit({ isLoading: true });
    try {
      const persisted = await this.adapter.list();
      const merged = this.mergeWithUnsaved(persisted);
      const savedActiveId = this.preferences.getItem(ACTIVE_PROJECT_KEY);
      const activeProject =
        (savedActiveId ? merged.find((p) => p.id === savedActiveId) : undefined) ??
        merged[0] ??
        null;

      if (activeProject) {
        this.preferences.setItem(ACTIVE_PROJECT_KEY, activeProject.id);
      } else {
        this.preferences.removeItem(ACTIVE_PROJECT_KEY);
      }

      this.emit({
        projects: merged,
        activeProjectId: activeProject?.id ?? null,
        storageError: null,
        isLoading: false,
        lastRestoredAt: new Date().toISOString(),
      });

      return { projects: merged, activeProject, error: null };
    } catch (error) {
      const storageErr =
        error instanceof StorageError
          ? error
          : new StorageError('BACKEND_UNAVAILABLE', 'Unable to restore saved library.', error);
      const merged = this.mergeWithUnsaved([]);
      this.emit({
        projects: merged,
        storageError: storageErr,
        isLoading: false,
      });
      return { projects: merged, activeProject: null, error: storageErr };
    }
  }

  async create(project: Project): Promise<void> {
    await this.save(project);
  }

  async load(id: ProjectId): Promise<Project | null> {
    const unsaved = this.unsavedProjects.get(id);
    if (unsaved) return unsaved;
    try {
      return await this.adapter.get(id);
    } catch (error) {
      const storageErr =
        error instanceof StorageError
          ? error
          : new StorageError('BACKEND_UNAVAILABLE', 'Unable to load project.', error);
      this.emit({ storageError: storageErr });
      return this.state.projects.find((p) => p.id === id) ?? null;
    }
  }

  async open(id: ProjectId): Promise<Project | null> {
    const project = await this.load(id);
    if (project) {
      this.setActiveProject(project.id);
    }
    return project;
  }

  setActiveProject(id: ProjectId | null): void {
    if (id) {
      this.preferences.setItem(ACTIVE_PROJECT_KEY, id);
    } else {
      this.preferences.removeItem(ACTIVE_PROJECT_KEY);
    }
    this.emit({ activeProjectId: id });
  }

  async save(project: Project): Promise<void> {
    this.setActiveProject(project.id);
    try {
      await this.adapter.upsert(project);
      this.unsavedProjects.delete(project.id);
      const persisted = await this.adapter.list();
      this.emit({
        projects: this.mergeWithUnsaved(persisted),
        storageError: null,
      });
    } catch (error) {
      const storageErr =
        error instanceof StorageError
          ? error
          : new StorageError(
              'BACKEND_UNAVAILABLE',
              'Could not persist changes to device storage. Export a portable backup.',
              error,
            );
      this.unsavedProjects.set(project.id, project);
      const remaining = this.state.projects.filter((p) => p.id !== project.id);
      this.emit({
        projects: this.mergeWithUnsaved(remaining),
        storageError: storageErr,
      });
      throw storageErr;
    }
  }

  async delete(id: ProjectId): Promise<void> {
    this.unsavedProjects.delete(id);
    try {
      await this.adapter.remove(id);
      const persisted = await this.adapter.list();
      const merged = this.mergeWithUnsaved(persisted);
      const nextActive =
        this.state.activeProjectId === id ? (merged[0]?.id ?? null) : this.state.activeProjectId;
      if (nextActive) {
        this.preferences.setItem(ACTIVE_PROJECT_KEY, nextActive);
      } else {
        this.preferences.removeItem(ACTIVE_PROJECT_KEY);
      }
      this.emit({
        projects: merged,
        activeProjectId: nextActive,
        storageError: null,
      });
    } catch (error) {
      const storageErr =
        error instanceof StorageError
          ? error
          : new StorageError('BACKEND_UNAVAILABLE', 'Unable to delete project from storage.', error);
      this.emit({ storageError: storageErr });
      throw storageErr;
    }
  }

  async exportBackupBytes(): Promise<Uint8Array> {
    if (this.unsavedProjects.size === 0) {
      try {
        return await this.adapter.exportBundle();
      } catch {
        // Fall through to in-memory state bundle export.
      }
    }
    const bundle = buildPortableBundle(this.state.projects, this.appId);
    return encodePortableBundle(bundle);
  }

  async importBackupBytes(bytes: Uint8Array, mode: 'merge' | 'replace' = 'merge'): Promise<void> {
    try {
      await this.adapter.importBundle(bytes, mode);
      if (mode === 'replace') {
        this.unsavedProjects.clear();
      }
      const persisted = await this.adapter.list();
      const merged = this.mergeWithUnsaved(persisted);
      const activeStillExists =
        this.state.activeProjectId && merged.some((p) => p.id === this.state.activeProjectId);
      const nextActive = activeStillExists ? this.state.activeProjectId : (merged[0]?.id ?? null);
      if (nextActive) {
        this.preferences.setItem(ACTIVE_PROJECT_KEY, nextActive);
      } else {
        this.preferences.removeItem(ACTIVE_PROJECT_KEY);
      }
      this.emit({
        projects: merged,
        activeProjectId: nextActive,
        storageError: null,
      });
    } catch (error) {
      const storageErr =
        error instanceof StorageError
          ? error
          : new StorageError(
              'INVALID_BUNDLE',
              'Backup import failed. Existing library records were preserved.',
              error,
            );
      this.emit({ storageError: storageErr });
      throw storageErr;
    }
  }
}

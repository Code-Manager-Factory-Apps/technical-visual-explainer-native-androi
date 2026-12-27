import type { StorageAdapter } from '../contracts/platform.ts';
import type { ExplainerFormat, Project, ProjectId } from '../contracts/project.ts';
import type { StorageError } from '../storage/types.ts';

export type LibrarySortOrder = 'updated-desc' | 'title-asc';

export interface LibraryFilter {
  readonly query?: string;
  readonly format?: ExplainerFormat | 'all';
}

export interface PreferenceStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LibraryState {
  readonly projects: readonly Project[];
  readonly activeProjectId: ProjectId | null;
  readonly unsavedProjectIds: ReadonlySet<ProjectId>;
  readonly storageError: StorageError | null;
  readonly storageTier: StorageAdapter<Project>['tier'];
  readonly isLoading: boolean;
  readonly lastRestoredAt: string | null;
}

export type LibraryListener = (state: LibraryState) => void;

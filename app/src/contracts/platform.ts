import type { Project, ProjectId } from './project';

export interface PickedDocument {
  readonly name: string;
  readonly mimeType: string;
  readonly text: string;
}

export interface DocumentPort {
  pickTextDocument(): Promise<PickedDocument | null>;
}

export interface ExportFile {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Blob | Uint8Array;
}

export interface ExportPort {
  download(file: ExportFile): Promise<void>;
  share?(file: ExportFile): Promise<'shared' | 'unavailable' | 'cancelled'>;
}

export interface StorageAdapter<T extends { readonly id: string }> {
  readonly tier: 'browser-local' | 'native-local' | 'peer-sync';
  list(): Promise<readonly T[]>;
  get(id: string): Promise<T | null>;
  upsert(value: T): Promise<void>;
  remove(id: string): Promise<void>;
  subscribe(listener: (values: readonly T[]) => void): () => void;
  exportBundle(): Promise<Uint8Array>;
  importBundle(data: Uint8Array, mode: 'merge' | 'replace'): Promise<void>;
}

export interface SharePort {
  shareFile(file: ExportFile): Promise<'shared' | 'unavailable' | 'cancelled'>;
}

export interface PlatformPorts {
  readonly runtime: 'browser' | 'tauri';
  readonly documents: DocumentPort;
  readonly exports: ExportPort;
  readonly sharing: SharePort;
  readonly projects: StorageAdapter<Project>;
}

export interface ProjectRepository {
  create(project: Project): Promise<void>;
  load(id: ProjectId): Promise<Project | null>;
  save(project: Project): Promise<void>;
  delete(id: ProjectId): Promise<void>;
  watch(listener: (projects: readonly Project[]) => void): () => void;
}

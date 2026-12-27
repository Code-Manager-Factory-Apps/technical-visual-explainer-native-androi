import type { Project } from '../contracts/project';
import type { DocumentPort, ExportFile, ExportPort, PlatformPorts, SharePort, StorageAdapter } from '../contracts/platform';

const STORAGE_KEY = 'technical-visual-explainer.projects.v1';

function toBlob(file: ExportFile): Blob {
  if (file.bytes instanceof Blob) return file.bytes;
  const copy = new Uint8Array(file.bytes.byteLength);
  copy.set(file.bytes);
  return new Blob([copy.buffer], { type: file.mimeType });
}

function readProjects<T extends { readonly id: string }>(): T[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch {
    return [];
  }
}

function createBrowserStorage<T extends { readonly id: string }>(): StorageAdapter<T> {
  const listeners = new Set<(items: readonly T[]) => void>();
  let memory = readProjects<T>();
  const persist = () => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch { /* memory keeps this session usable */ }
    for (const listener of listeners) listener([...memory]);
  };
  return {
    tier: 'browser-local',
    async list() { return [...memory]; },
    async get(id) { return memory.find((item) => item.id === id) ?? null; },
    async upsert(value) { memory = [...memory.filter((item) => item.id !== value.id), value]; persist(); },
    async remove(id) { memory = memory.filter((item) => item.id !== id); persist(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async exportBundle() { return new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, items: memory })); },
    async importBundle(data, mode) {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(data));
      if (!parsed || typeof parsed !== 'object' || !('items' in parsed) || !Array.isArray(parsed.items)) throw new Error('Invalid project backup.');
      const incoming = parsed.items as T[];
      memory = mode === 'replace' ? incoming : [...memory.filter((item) => !incoming.some((next) => next.id === item.id)), ...incoming];
      persist();
    },
  };
}

const documents: DocumentPort = {
  async pickTextDocument() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.txt,.md,.markdown,text/plain,text/markdown,application/pdf';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain');
        if (mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
          try {
            const { ingestBrowserFile } = await import('../intake/intake-pipeline');
            const result = await ingestBrowserFile(file);
            if (!result.ok) throw new Error(`${result.message} ${result.actionHint}`);
            resolve({ name: result.document.name, mimeType, text: result.document.text });
          } catch (error) {
            reject(error);
          }
          return;
        }
        resolve({ name: file.name, mimeType, text: await file.text() });
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  },
};

async function download(file: ExportFile): Promise<void> {
  const blob = toBlob(file);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const sharing: SharePort = {
  async shareFile(file) {
    if (!navigator.share || !navigator.canShare) return 'unavailable';
    const blob = toBlob(file);
    const nativeFile = new File([blob], file.name, { type: file.mimeType });
    if (!navigator.canShare({ files: [nativeFile] })) return 'unavailable';
    try { await navigator.share({ files: [nativeFile], title: file.name }); return 'shared'; }
    catch (error) { return error instanceof DOMException && error.name === 'AbortError' ? 'cancelled' : 'unavailable'; }
  },
};

const exports: ExportPort = {
  download,
  share: sharing.shareFile,
};

export function createBrowserPorts(): PlatformPorts {
  return { runtime: 'browser', documents, exports, sharing, projects: createBrowserStorage<Project>() };
}

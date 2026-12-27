import { invoke } from '@tauri-apps/api/core';
import { shareFile } from '@choochmeque/tauri-plugin-sharekit-api';
import type { PlatformPorts } from '../contracts/platform';
import { createBrowserPorts } from './browser-ports';
import { isTauriRuntime } from './native-gate';

/** Native commands are invoked only after the runtime marker is observed. */
export function createTauriPorts(): PlatformPorts {
  const browser = createBrowserPorts();
  return {
    ...browser,
    runtime: 'tauri',
    documents: {
      async pickTextDocument() {
        if (!isTauriRuntime()) return browser.documents.pickTextDocument();
        const picked = await invoke<{ name: string; mimeType: string; text: string } | null>('pick_text_document');
        return picked;
      },
    },
    exports: {
      async download(file) {
        if (!isTauriRuntime()) return browser.exports.download(file);
        await invoke<boolean>('save_export', { name: file.name, mimeType: file.mimeType, bytes: Array.from(file.bytes instanceof Blob ? new Uint8Array(await file.bytes.arrayBuffer()) : file.bytes) });
      },
      async share(file) {
        if (!isTauriRuntime()) return browser.sharing.shareFile(file);
        try {
          const path = await invoke<string>('stage_share_export', { name: file.name, mimeType: file.mimeType, bytes: Array.from(file.bytes instanceof Blob ? new Uint8Array(await file.bytes.arrayBuffer()) : file.bytes) });
          if (!isTauriRuntime()) return browser.sharing.shareFile(file);
          const normalizedPath = path.replaceAll('\\', '/');
          const fileUrl = `file://${normalizedPath.match(/^[A-Za-z]:\//) ? '/' : ''}${encodeURI(normalizedPath)}`;
          await shareFile(fileUrl, { mimeType: file.mimeType, title: file.name });
          return 'shared';
        } catch {
          return 'unavailable';
        }
      },
    },
  };
}

import type { PlatformPorts } from '../contracts/platform';
import { createBrowserPorts } from './browser-ports';
import { isTauriRuntime } from './native-gate';

/** Keep the browser path free of native imports; load Tauri adapters only inside Tauri. */
export async function composePlatform(): Promise<PlatformPorts> {
  if (!isTauriRuntime()) return createBrowserPorts();
  const { createTauriPorts } = await import('./tauri-ports');
  if (!isTauriRuntime()) return createBrowserPorts();
  return createTauriPorts();
}

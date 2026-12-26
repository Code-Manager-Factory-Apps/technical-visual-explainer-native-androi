/** Test this immediately before every native-only load or call. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function withTauri<T>(operation: () => Promise<T>): Promise<T | null> {
  if (!isTauriRuntime()) return null;
  return operation();
}

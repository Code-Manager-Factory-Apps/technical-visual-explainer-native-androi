import { extractPdfText, type PdfExtractOptions } from './pdf-extractor.ts';
import type { PdfWorkerRequest, PdfWorkerResponse } from './pdf-worker.ts';
import type { IntakeResult } from './types.ts';

let nextRequestId = 1;

export interface WorkerPdfOptions extends PdfExtractOptions {
  /** Maximum time to wait for the worker before failing gracefully. */
  readonly timeoutMs?: number;
  /** Force direct in-thread extraction (useful in tests or non-worker contexts). */
  readonly disableWorker?: boolean;
}

/**
 * Extracts PDF text in a bundled Web Worker when available, falling back
 * to direct async extraction when `Worker` is unavailable.
 */
export async function extractPdfInWorker(
  bytes: Uint8Array,
  options: WorkerPdfOptions = {},
): Promise<IntakeResult> {
  if (options.disableWorker || typeof Worker === 'undefined') {
    return extractPdfText(bytes, options);
  }

  const timeoutMs = options.timeoutMs ?? 15_000;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const buffer = copy.buffer;
  const id = nextRequestId++;

  return new Promise<IntakeResult>((resolve) => {
    let settled = false;
    let worker: Worker;

    const finish = (result: IntakeResult) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      worker?.terminate();
      resolve(result);
    };

    const timer = globalThis.setTimeout(() => {
      finish({
        ok: false,
        code: 'malformed',
        message: 'PDF extraction timed out.',
        actionHint: 'Try a smaller PDF or paste the text directly.',
      });
    }, timeoutMs);

    try {
      worker = new Worker(new URL('./pdf-worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      globalThis.clearTimeout(timer);
      void extractPdfText(bytes, options).then(resolve);
      return;
    }

    worker.onmessage = (event: MessageEvent<PdfWorkerResponse>) => {
      if (event.data?.id !== id) return;
      finish(event.data.result);
    };

    worker.onerror = () => {
      finish({
        ok: false,
        code: 'malformed',
        message: 'The PDF worker encountered an unexpected error.',
        actionHint: 'Try re-exporting the PDF or paste the text directly.',
      });
    };

    const request: PdfWorkerRequest = {
      id,
      bytes: buffer,
      fileName: options.fileName,
      limits: options.limits,
    };

    worker.postMessage(request, [buffer]);
  });
}

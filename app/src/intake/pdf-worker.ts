import { extractPdfText } from './pdf-extractor.ts';
import type { IntakeLimits, IntakeResult } from './types.ts';

export interface PdfWorkerRequest {
  readonly id: number;
  readonly bytes: ArrayBuffer;
  readonly fileName?: string;
  readonly limits?: Partial<IntakeLimits>;
}

export interface PdfWorkerResponse {
  readonly id: number;
  readonly result: IntakeResult;
}

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<PdfWorkerRequest>) => void) | null;
  postMessage: (message: PdfWorkerResponse) => void;
};

if (typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = async (event: MessageEvent<PdfWorkerRequest>) => {
    const { id, bytes, fileName, limits } = event.data;
    try {
      const result = await extractPdfText(new Uint8Array(bytes), { fileName, limits });
      workerScope.postMessage({ id, result });
    } catch {
      workerScope.postMessage({
        id,
        result: {
          ok: false,
          code: 'malformed',
          message: 'Unable to read this PDF in the background worker.',
          actionHint: 'Try re-exporting the PDF or paste the text directly.',
        },
      });
    }
  };
}

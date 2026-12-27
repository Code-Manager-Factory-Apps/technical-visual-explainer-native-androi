import { extractPdfInWorker, type WorkerPdfOptions } from './pdf-worker-client.ts';
import { createRouterSampleDocument } from './router-sample.ts';
import { detectSourceKind, ingestTextInput } from './text-intake.ts';
import type { IntakeLimits, IntakeResult, RawDocumentInput } from './types.ts';

export interface DocumentIntakeOptions extends WorkerPdfOptions {
  readonly limits?: Partial<IntakeLimits>;
}

/**
 * Unified offline intake pipeline for pasted text, TXT, Markdown, and local PDF files.
 */
export async function ingestDocument(
  input: RawDocumentInput,
  options: DocumentIntakeOptions = {},
): Promise<IntakeResult> {
  const kind = detectSourceKind(input.name, input.mimeType, input.kindHint);

  if (kind === 'unsupported') {
    return {
      ok: false,
      code: 'unsupported',
      message: `Unsupported file type${input.name ? ` (${input.name})` : ''}.`,
      actionHint: 'Choose a plain-text (.txt), Markdown (.md), or text-based PDF (.pdf) file, or paste the text directly.',
    };
  }

  if (kind === 'pdf-text') {
    if (input.bytes) {
      return extractPdfInWorker(input.bytes, {
        ...options,
        fileName: input.name,
      });
    }
    if (typeof input.text === 'string' && input.text.trim().length > 0) {
      const textResult = ingestTextInput(input.text, {
        fileName: input.name,
        mimeType: input.mimeType,
        kindHint: 'plain-text',
        limits: options.limits,
      });
      if (!textResult.ok) return textResult;
      return {
        ...textResult,
        document: {
          ...textResult.document,
          kind: 'pdf-text',
        },
      };
    }
    return {
      ok: false,
      code: 'empty',
      message: 'No PDF bytes or selectable text were provided.',
      actionHint: 'Select a local PDF file or paste the text directly.',
    };
  }

  if (input.bytes) {
    const limits = options.limits;
    const maxBytes = (limits?.maxTextChars ?? 512_000) * 4;
    if (input.bytes.byteLength > maxBytes) {
      return {
        ok: false,
        code: 'oversized',
        message: 'This text file is too large to process in one pass.',
        actionHint: 'Split the file into smaller chapters or paste the section you need.',
      };
    }
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(input.bytes);
    return ingestTextInput(decoded, {
      fileName: input.name,
      mimeType: input.mimeType,
      kindHint: kind,
      limits: options.limits,
    });
  }

  return ingestTextInput(input.text ?? '', {
    fileName: input.name,
    mimeType: input.mimeType,
    kindHint: kind,
    limits: options.limits,
  });
}

/**
 * Reads a browser `File` (TXT, Markdown, or PDF) and runs it through `ingestDocument`.
 */
export async function ingestBrowserFile(
  file: File,
  options: DocumentIntakeOptions = {},
): Promise<IntakeResult> {
  const kind = detectSourceKind(file.name, file.type);
  if (kind === 'unsupported') {
    return {
      ok: false,
      code: 'unsupported',
      message: `Unsupported file type (${file.name}).`,
      actionHint: 'Choose a .txt, .md, or text-based .pdf file.',
    };
  }

  if (kind === 'pdf-text') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return ingestDocument(
      { name: file.name, mimeType: file.type || 'application/pdf', bytes, kindHint: 'pdf-text' },
      options,
    );
  }

  const text = await file.text();
  return ingestDocument(
    { name: file.name, mimeType: file.type || 'text/plain', text, kindHint: kind },
    options,
  );
}

/**
 * Loads the built-in original router walkthrough without any network access.
 */
export function loadRouterSample(): IntakeResult {
  return {
    ok: true,
    document: createRouterSampleDocument(),
    warnings: [],
    uncertainOrder: false,
  };
}

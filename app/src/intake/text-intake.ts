import type { SourceDocument, SourceKind } from '../contracts/project.ts';
import {
  DEFAULT_INTAKE_LIMITS,
  type IntakeLimits,
  type IntakeResult,
} from './types.ts';

const UNSUPPORTED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.pptx',
  '.exe',
  '.bin',
  '.mp3',
  '.mp4',
  '.wav',
]);

function getLowerExtension(fileName?: string): string {
  if (!fileName) return '';
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
}

export function detectSourceKind(
  fileName?: string,
  mimeType?: string,
  kindHint?: SourceKind,
): SourceKind | 'unsupported' {
  if (kindHint) return kindHint;
  const ext = getLowerExtension(fileName);
  const mime = (mimeType ?? '').toLowerCase().split(';')[0].trim();

  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf-text';
  if (ext === '.md' || ext === '.markdown' || mime === 'text/markdown') return 'markdown';
  if (ext === '.txt' || mime === 'text/plain') return 'plain-text';
  if (ext && UNSUPPORTED_EXTENSIONS.has(ext)) return 'unsupported';
  if (mime && !mime.startsWith('text/') && mime !== 'application/octet-stream') {
    return 'unsupported';
  }
  return 'plain-text';
}

export function containsBinaryNoise(text: string): boolean {
  if (text.includes('\u0000')) return true;
  const sampleLen = Math.min(text.length, 4096);
  if (sampleLen === 0) return false;
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const code = text.charCodeAt(i);
    const isAllowedControl = code === 9 || code === 10 || code === 12 || code === 13;
    if (code < 32 && !isAllowedControl) {
      controlCount++;
    }
  }
  return controlCount / sampleLen > 0.1;
}

export interface NormalizedPages {
  readonly text: string;
  readonly pageOffsets: readonly number[];
}

/**
 * Normalizes line endings and computes page boundary offsets from form-feed (`\f`) breaks.
 * Retains ordered lines within each page and records each page's start offset in `pageOffsets`.
 */
export function normalizeTextPages(rawText: string): NormalizedPages {
  const withoutBom = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText;
  const normalizedNewlines = withoutBom.replace(/\r\n?/g, '\n');
  const rawPages = normalizedNewlines.split('\f');
  const nonEmptyPages = rawPages
    .map((page) => page.replace(/^\n+|\n+$/g, ''))
    .filter((page) => page.trim().length > 0);

  if (nonEmptyPages.length === 0) {
    return { text: '', pageOffsets: [] };
  }

  return joinPagesWithOffsets(nonEmptyPages);
}

/**
 * Joins ordered page strings with a blank line separator and returns exact
 * character offsets for the start of each page in the resulting `text`.
 */
export function joinPagesWithOffsets(pages: readonly string[]): NormalizedPages {
  if (pages.length === 0) {
    return { text: '', pageOffsets: [] };
  }
  const separator = '\n\n';
  const offsets: number[] = [];
  let cursor = 0;
  for (let i = 0; i < pages.length; i++) {
    offsets.push(cursor);
    cursor += pages[i].length;
    if (i < pages.length - 1) {
      cursor += separator.length;
    }
  }
  return {
    text: pages.join(separator),
    pageOffsets: offsets,
  };
}

/**
 * Splits a `SourceDocument` back into individual page strings using its `pageOffsets`.
 */
export function splitDocumentPages(doc: SourceDocument): readonly string[] {
  if (!doc.text.trim()) return [];
  if (doc.pageOffsets.length <= 1) return [doc.text];
  const pages: string[] = [];
  for (let i = 0; i < doc.pageOffsets.length; i++) {
    const start = doc.pageOffsets[i];
    const end = i + 1 < doc.pageOffsets.length ? doc.pageOffsets[i + 1] : doc.text.length;
    pages.push(doc.text.slice(start, end).replace(/\n+$/, ''));
  }
  return pages;
}

export interface TextIntakeOptions {
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly kindHint?: SourceKind;
  readonly limits?: Partial<IntakeLimits>;
}

export function ingestTextInput(
  rawText: string,
  options: TextIntakeOptions = {},
): IntakeResult {
  const limits: IntakeLimits = { ...DEFAULT_INTAKE_LIMITS, ...options.limits };
  const detectedKind = detectSourceKind(options.fileName, options.mimeType, options.kindHint);

  if (detectedKind === 'unsupported') {
    return {
      ok: false,
      code: 'unsupported',
      message: `Unsupported file type${options.fileName ? ` (${options.fileName})` : ''}.`,
      actionHint: 'Choose a plain-text (.txt), Markdown (.md), or text-based PDF (.pdf) file, or paste the text directly.',
    };
  }

  if (rawText.length > limits.maxTextChars) {
    return {
      ok: false,
      code: 'oversized',
      message: `Input is too large (${rawText.length.toLocaleString()} characters; limit is ${limits.maxTextChars.toLocaleString()}).`,
      actionHint: 'Trim the selection or split the guide into smaller sections before importing.',
    };
  }

  if (containsBinaryNoise(rawText)) {
    return {
      ok: false,
      code: 'malformed',
      message: 'The input contains unreadable binary bytes instead of plain text.',
      actionHint: 'Export the document as UTF-8 text or Markdown, or paste the text directly.',
    };
  }

  const normalized = normalizeTextPages(rawText);
  if (normalized.text.trim().length === 0) {
    return {
      ok: false,
      code: 'empty',
      message: 'No readable text was found in this input.',
      actionHint: 'Paste your instructions or open a non-empty TXT, Markdown, or text-based PDF file.',
    };
  }

  const kind: SourceKind = detectedKind === 'pdf-text' ? 'plain-text' : detectedKind;

  return {
    ok: true,
    document: {
      text: normalized.text,
      kind,
      pageOffsets: normalized.pageOffsets,
      ...(options.fileName ? { fileName: options.fileName } : {}),
    },
    warnings: [],
    uncertainOrder: false,
  };
}

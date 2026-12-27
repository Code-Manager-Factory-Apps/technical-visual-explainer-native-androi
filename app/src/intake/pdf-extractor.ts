import {
  DEFAULT_INTAKE_LIMITS,
  type IntakeLimits,
  type IntakeResult,
  type IntakeWarning,
} from './types.ts';
import { joinPagesWithOffsets } from './text-intake.ts';

interface PdfObject {
  readonly id: number;
  readonly dict: string;
  readonly streamBytes: Uint8Array | null;
}

interface TextRun {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly seq: number;
}

type PdfToken =
  | { readonly type: 'string'; readonly value: string }
  | { readonly type: 'array'; readonly items: readonly PdfToken[] }
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'op'; readonly value: string }
  | { readonly type: 'other'; readonly value: string };

const latin1Decoder = new TextDecoder('latin1');
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

function decodeLatin1(bytes: Uint8Array): string {
  return latin1Decoder.decode(bytes);
}

async function inflateBytes(
  compressed: Uint8Array,
  format: 'deflate' | 'deflate-raw',
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not available in this runtime.');
  }
  const stream = new DecompressionStream(format);
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function decompressStream(
  rawBytes: Uint8Array,
  dict: string,
): Promise<Uint8Array | null> {
  const filterMatch = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(dict);
  if (!filterMatch) return rawBytes;

  const filterSpec = filterMatch[1];
  if (
    filterSpec.includes('/DCTDecode') ||
    filterSpec.includes('/JPXDecode') ||
    filterSpec.includes('/CCITTFaxDecode') ||
    filterSpec.includes('/JBIG2Decode')
  ) {
    return null;
  }

  let data = rawBytes;

  if (filterSpec.includes('/ASCIIHexDecode')) {
    const hex = decodeLatin1(data).replace(/[^0-9A-Fa-f]/g, '');
    const out = new Uint8Array(Math.floor(hex.length / 2));
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    data = out;
  }

  if (filterSpec.includes('/FlateDecode')) {
    try {
      return await inflateBytes(data, 'deflate');
    } catch {
      try {
        return await inflateBytes(data, 'deflate-raw');
      } catch {
        return null;
      }
    }
  }

  return data;
}

function parsePdfObjects(rawText: string, rawBytes: Uint8Array): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  const objRegex = /(?:^|[\r\n])\s*(\d+)\s+\d+\s+obj\b/g;
  let match: RegExpExecArray | null;

  while ((match = objRegex.exec(rawText)) !== null) {
    const id = Number(match[1]);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = rawText.indexOf('endobj', bodyStart);
    if (endObjIdx === -1) continue;

    const body = rawText.slice(bodyStart, endObjIdx);
    const streamKeywordIdx = body.indexOf('stream');
    if (streamKeywordIdx !== -1) {
      const dict = body.slice(0, streamKeywordIdx);
      let dataStart = bodyStart + streamKeywordIdx + 'stream'.length;
      if (rawText[dataStart] === '\r' && rawText[dataStart + 1] === '\n') {
        dataStart += 2;
      } else if (rawText[dataStart] === '\n' || rawText[dataStart] === '\r') {
        dataStart += 1;
      }
      const endStreamRel = rawText.indexOf('endstream', dataStart);
      if (endStreamRel !== -1 && endStreamRel <= endObjIdx) {
        let dataEnd = endStreamRel;
        if (rawText[dataEnd - 1] === '\n') dataEnd--;
        if (rawText[dataEnd - 1] === '\r') dataEnd--;
        const streamBytes = rawBytes.subarray(dataStart, Math.max(dataStart, dataEnd));
        objects.set(id, { id, dict, streamBytes });
        continue;
      }
    }

    objects.set(id, { id, dict: body, streamBytes: null });
  }

  return objects;
}

function isEncryptedPdf(rawText: string, objects: Map<number, PdfObject>): boolean {
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(rawText) || /\/Encrypt\s*<</.test(rawText)) {
    return true;
  }
  for (const obj of objects.values()) {
    if (/\/Filter\s*\/Standard\b/.test(obj.dict) && /\/V\s+\d/.test(obj.dict)) {
      return true;
    }
  }
  return false;
}

function parseRefList(text: string): number[] {
  const refs: number[] = [];
  const refRegex = /(\d+)\s+\d+\s+R/g;
  let m: RegExpExecArray | null;
  while ((m = refRegex.exec(text)) !== null) {
    refs.push(Number(m[1]));
  }
  return refs;
}

function collectOrderedPageIds(objects: Map<number, PdfObject>): {
  readonly pageIds: number[];
  readonly uncertainTree: boolean;
} {
  const pagesNodes: PdfObject[] = [];
  const leafPages: PdfObject[] = [];

  for (const obj of objects.values()) {
    if (/\/Type\s*\/Pages\b/.test(obj.dict)) {
      pagesNodes.push(obj);
    } else if (/\/Type\s*\/Page\b/.test(obj.dict)) {
      leafPages.push(obj);
    }
  }

  const rootPages = pagesNodes.find((node) => !/\/Parent\s+\d+\s+\d+\s+R/.test(node.dict)) ?? pagesNodes[0];
  if (rootPages) {
    const visited = new Set<number>();
    const ordered: number[] = [];

    const walk = (nodeId: number): void => {
      if (visited.has(nodeId)) return;
      visited.add(nodeId);
      const obj = objects.get(nodeId);
      if (!obj) return;
      if (/\/Type\s*\/Pages\b/.test(obj.dict)) {
        const kidsMatch = /\/Kids\s*\[([^\]]*)\]/.exec(obj.dict);
        if (kidsMatch) {
          for (const kidId of parseRefList(kidsMatch[1])) {
            walk(kidId);
          }
        }
      } else if (/\/Type\s*\/Page\b/.test(obj.dict)) {
        ordered.push(nodeId);
      }
    };

    walk(rootPages.id);
    if (ordered.length > 0) {
      return { pageIds: ordered, uncertainTree: false };
    }
  }

  return {
    pageIds: leafPages.map((p) => p.id),
    uncertainTree: leafPages.length > 1,
  };
}

function decodePdfLiteralBytes(bytes: number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  const arr = new Uint8Array(bytes);
  const utf8 = utf8Decoder.decode(arr);
  if (!utf8.includes('\uFFFD')) return utf8;
  return decodeLatin1(arr);
}

function readLiteralString(src: string, start: number): { value: string; next: number } {
  let i = start + 1;
  let depth = 1;
  const bytes: number[] = [];

  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === '\\') {
      i++;
      if (i >= src.length) break;
      const esc = src[i];
      if (esc === 'n') { bytes.push(10); i++; }
      else if (esc === 'r') { bytes.push(13); i++; }
      else if (esc === 't') { bytes.push(9); i++; }
      else if (esc === 'b') { bytes.push(8); i++; }
      else if (esc === 'f') { bytes.push(12); i++; }
      else if (esc === '\r') {
        i++;
        if (src[i] === '\n') i++;
      } else if (esc === '\n') {
        i++;
      } else if (esc >= '0' && esc <= '7') {
        let oct = esc;
        if (i + 1 < src.length && src[i + 1] >= '0' && src[i + 1] <= '7') {
          oct += src[++i];
          if (i + 1 < src.length && src[i + 1] >= '0' && src[i + 1] <= '7') {
            oct += src[++i];
          }
        }
        bytes.push(parseInt(oct, 8) & 0xff);
        i++;
      } else {
        bytes.push(esc.charCodeAt(0) & 0xff);
        i++;
      }
      continue;
    }

    if (ch === '(') {
      depth++;
      bytes.push(40);
      i++;
      continue;
    }
    if (ch === ')') {
      depth--;
      if (depth > 0) bytes.push(41);
      i++;
      continue;
    }

    bytes.push(ch.charCodeAt(0) & 0xff);
    i++;
  }

  return { value: decodePdfLiteralBytes(bytes), next: i };
}

function readHexString(src: string, start: number): { value: string; next: number } {
  const end = src.indexOf('>', start + 1);
  const stop = end === -1 ? src.length : end;
  const hex = src.slice(start + 1, stop).replace(/\s+/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < hex.length; i += 2) {
    const pair = i + 1 < hex.length ? hex.slice(i, i + 2) : `${hex[i]}0`;
    bytes.push(parseInt(pair, 16) & 0xff);
  }
  return {
    value: decodePdfLiteralBytes(bytes),
    next: end === -1 ? src.length : end + 1,
  };
}

function tokenizeContentStream(src: string): PdfToken[] {
  const tokens: PdfToken[] = [];
  let i = 0;

  const skipWsAndComments = (): void => {
    while (i < src.length) {
      const ch = src[i];
      if (ch === '%') {
        while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
      } else if (/\s/.test(ch)) {
        i++;
      } else {
        break;
      }
    }
  };

  const readToken = (): PdfToken | null => {
    skipWsAndComments();
    if (i >= src.length) return null;
    const ch = src[i];

    if (ch === '(') {
      const res = readLiteralString(src, i);
      i = res.next;
      return { type: 'string', value: res.value };
    }
    if (ch === '<') {
      if (src[i + 1] === '<') {
        i += 2;
        return { type: 'other', value: '<<' };
      }
      const res = readHexString(src, i);
      i = res.next;
      return { type: 'string', value: res.value };
    }
    if (ch === '>') {
      i += src[i + 1] === '>' ? 2 : 1;
      return { type: 'other', value: '>>' };
    }
    if (ch === '[') {
      i++;
      const items: PdfToken[] = [];
      while (i < src.length) {
        skipWsAndComments();
        if (src[i] === ']') {
          i++;
          break;
        }
        const inner = readToken();
        if (!inner) break;
        items.push(inner);
      }
      return { type: 'array', items };
    }
    if (ch === ']') {
      i++;
      return { type: 'other', value: ']' };
    }
    if (ch === '/') {
      const start = i++;
      while (i < src.length && !/[\s()<>\[\]{}\/%]/.test(src[i])) i++;
      return { type: 'other', value: src.slice(start, i) };
    }
    if (ch === "'" || ch === '"') {
      i++;
      return { type: 'op', value: ch };
    }

    const start = i;
    while (i < src.length && !/[\s()<>\[\]{}\/%'"]/.test(src[i])) i++;
    const word = src.slice(start, i);
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      return { type: 'number', value: Number(word) };
    }
    return { type: 'op', value: word };
  };

  while (i < src.length) {
    const tok = readToken();
    if (!tok) break;
    tokens.push(tok);
  }

  return tokens;
}

function extractRunsFromStream(streamText: string): {
  readonly runs: TextRun[];
  readonly hasDoOperator: boolean;
} {
  const tokens = tokenizeContentStream(streamText);
  const runs: TextRun[] = [];
  let hasDoOperator = false;

  let inText = false;
  let tx = 0;
  let ty = 0;
  let lx = 0;
  let ly = 0;
  let leading = 14;
  let seq = 0;
  let operands: PdfToken[] = [];

  const numAt = (idx: number): number => {
    const tok = operands[idx];
    return tok && tok.type === 'number' ? tok.value : 0;
  };

  const emitString = (text: string): void => {
    if (!text) return;
    runs.push({ text, x: tx, y: ty, seq: seq++ });
    tx += text.length * 4;
  };

  for (const tok of tokens) {
    if (tok.type !== 'op') {
      operands.push(tok);
      continue;
    }

    const op = tok.value;
    switch (op) {
      case 'BT':
        inText = true;
        tx = 0;
        ty = 0;
        lx = 0;
        ly = 0;
        break;
      case 'ET':
        inText = false;
        break;
      case 'TL':
        if (operands.length >= 1) leading = numAt(operands.length - 1);
        break;
      case 'Td':
        if (operands.length >= 2) {
          lx += numAt(operands.length - 2);
          ly += numAt(operands.length - 1);
          tx = lx;
          ty = ly;
        }
        break;
      case 'TD':
        if (operands.length >= 2) {
          const dx = numAt(operands.length - 2);
          const dy = numAt(operands.length - 1);
          leading = -dy;
          lx += dx;
          ly += dy;
          tx = lx;
          ty = ly;
        }
        break;
      case 'Tm':
        if (operands.length >= 6) {
          lx = numAt(operands.length - 2);
          ly = numAt(operands.length - 1);
          tx = lx;
          ty = ly;
        }
        break;
      case 'T*':
        ly -= leading;
        tx = lx;
        ty = ly;
        break;
      case 'Tj':
        if (inText && operands.length >= 1) {
          const last = operands[operands.length - 1];
          if (last.type === 'string') emitString(last.value);
        }
        break;
      case "'":
        if (inText && operands.length >= 1) {
          ly -= leading;
          tx = lx;
          ty = ly;
          const last = operands[operands.length - 1];
          if (last.type === 'string') emitString(last.value);
        }
        break;
      case '"':
        if (inText && operands.length >= 3) {
          ly -= leading;
          tx = lx;
          ty = ly;
          const last = operands[operands.length - 1];
          if (last.type === 'string') emitString(last.value);
        }
        break;
      case 'TJ':
        if (inText && operands.length >= 1) {
          const last = operands[operands.length - 1];
          if (last.type === 'array') {
            let combined = '';
            for (const item of last.items) {
              if (item.type === 'string') {
                combined += item.value;
              } else if (item.type === 'number' && item.value < -120) {
                if (combined.length > 0 && !combined.endsWith(' ')) {
                  combined += ' ';
                }
              }
            }
            emitString(combined);
          }
        }
        break;
      case 'Do':
        hasDoOperator = true;
        break;
      default:
        break;
    }

    operands = [];
  }

  return { runs, hasDoOperator };
}

function orderPageLines(runs: readonly TextRun[]): {
  readonly text: string;
  readonly uncertainOrder: boolean;
} {
  if (runs.length === 0) return { text: '', uncertainOrder: false };

  let uncertainOrder = false;
  for (let i = 1; i < runs.length; i++) {
    if (runs[i].y > runs[i - 1].y + 8) {
      uncertainOrder = true;
      break;
    }
  }

  const sortedByY = [...runs].sort((a, b) => {
    const dy = b.y - a.y;
    if (Math.abs(dy) > 2.5) return dy;
    return a.x - b.x;
  });

  const lines: TextRun[][] = [];
  for (const run of sortedByY) {
    const currentLine = lines[lines.length - 1];
    if (!currentLine || Math.abs(currentLine[0].y - run.y) > 2.5) {
      lines.push([run]);
    } else {
      currentLine.push(run);
    }
  }

  const formattedLines = lines
    .map((line) => {
      line.sort((a, b) => a.x - b.x);
      let joined = '';
      for (const part of line) {
        const cleaned = part.text.replace(/\s+/g, ' ');
        if (!cleaned) continue;
        if (!joined) {
          joined = cleaned.trimStart();
        } else if (joined.endsWith(' ') || cleaned.startsWith(' ')) {
          joined += cleaned;
        } else {
          joined += ` ${cleaned}`;
        }
      }
      return joined.trimEnd();
    })
    .filter((line) => line.trim().length > 0);

  return {
    text: formattedLines.join('\n'),
    uncertainOrder,
  };
}

export interface PdfExtractOptions {
  readonly fileName?: string;
  readonly limits?: Partial<IntakeLimits>;
}

/**
 * Pure TypeScript local PDF text extractor.
 * Validates structure, rejects encrypted/scanned/malformed/oversized PDFs,
 * and preserves page boundaries and physical reading order.
 */
export async function extractPdfText(
  bytes: Uint8Array,
  options: PdfExtractOptions = {},
): Promise<IntakeResult> {
  const limits: IntakeLimits = { ...DEFAULT_INTAKE_LIMITS, ...options.limits };

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      code: 'empty',
      message: 'This PDF file is empty (0 bytes).',
      actionHint: 'Choose a non-empty PDF file or paste the instructions directly.',
    };
  }

  if (bytes.byteLength > limits.maxPdfBytes) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
    const limitMb = (limits.maxPdfBytes / (1024 * 1024)).toFixed(0);
    return {
      ok: false,
      code: 'oversized',
      message: `PDF is too large (${mb} MB; limit is ${limitMb} MB).`,
      actionHint: 'Split the PDF into smaller chapters or paste the relevant pages directly.',
    };
  }

  const headerSlice = decodeLatin1(bytes.subarray(0, Math.min(bytes.byteLength, 1024)));
  if (!headerSlice.includes('%PDF-')) {
    return {
      ok: false,
      code: 'malformed',
      message: 'This file does not have a valid PDF header.',
      actionHint: 'Check that the file is a real PDF, or paste the instructions directly.',
    };
  }

  const rawText = decodeLatin1(bytes);
  const objects = parsePdfObjects(rawText, bytes);

  if (isEncryptedPdf(rawText, objects)) {
    return {
      ok: false,
      code: 'locked',
      message: 'This PDF is encrypted or password-protected.',
      actionHint: 'Unlock or print-to-PDF without a password first, or paste the text directly.',
    };
  }

  if (objects.size === 0) {
    return {
      ok: false,
      code: 'malformed',
      message: 'No readable PDF objects were found in this file.',
      actionHint: 'The PDF may be truncated or corrupted. Try re-exporting it or pasting the text.',
    };
  }

  const { pageIds, uncertainTree } = collectOrderedPageIds(objects);
  if (pageIds.length > limits.maxPdfPages) {
    return {
      ok: false,
      code: 'oversized',
      message: `This PDF has ${pageIds.length} pages, which exceeds the ${limits.maxPdfPages}-page limit.`,
      actionHint: 'Extract the 1–2 pages you need or paste the text directly.',
    };
  }

  let hasImageMarkers = false;
  for (const obj of objects.values()) {
    if (/\/Subtype\s*\/Image\b/.test(obj.dict)) {
      hasImageMarkers = true;
      break;
    }
  }

  const pageTexts: string[] = [];
  let uncertainOrder = uncertainTree;
  let failedDecompressions = 0;

  if (pageIds.length > 0) {
    for (const pageId of pageIds) {
      const pageObj = objects.get(pageId);
      if (!pageObj) continue;

      const contentsMatch = /\/Contents\s*(?:\[([^\]]*)\]|(\d+\s+\d+\s+R))/.exec(pageObj.dict);
      const contentRefs = contentsMatch
        ? parseRefList(contentsMatch[1] ?? contentsMatch[2] ?? '')
        : [];

      const pageRuns: TextRun[] = [];
      for (const refId of contentRefs) {
        const contentObj = objects.get(refId);
        if (!contentObj?.streamBytes) continue;
        const decoded = await decompressStream(contentObj.streamBytes, contentObj.dict);
        if (!decoded) {
          failedDecompressions++;
          continue;
        }
        const streamStr = decodeLatin1(decoded);
        const { runs, hasDoOperator } = extractRunsFromStream(streamStr);
        if (hasDoOperator) hasImageMarkers = true;
        pageRuns.push(...runs);
      }

      const ordered = orderPageLines(pageRuns);
      if (ordered.uncertainOrder) uncertainOrder = true;
      if (ordered.text.trim().length > 0) {
        pageTexts.push(ordered.text);
      }
    }
  } else {
    // Fallback when /Type /Page objects are missing: scan any text streams in object order.
    uncertainOrder = true;
    for (const obj of objects.values()) {
      if (!obj.streamBytes) continue;
      const decoded = await decompressStream(obj.streamBytes, obj.dict);
      if (!decoded) continue;
      const streamStr = decodeLatin1(decoded);
      if (!streamStr.includes('BT')) continue;
      const { runs } = extractRunsFromStream(streamStr);
      const ordered = orderPageLines(runs);
      if (ordered.text.trim().length > 0) {
        pageTexts.push(ordered.text);
      }
    }
  }

  if (pageTexts.length === 0) {
    if (failedDecompressions > 0 && !hasImageMarkers) {
      return {
        ok: false,
        code: 'malformed',
        message: 'Could not decode the compressed text streams in this PDF.',
        actionHint: 'Re-export the PDF or paste the text directly.',
      };
    }
    if (hasImageMarkers) {
      return {
        ok: false,
        code: 'scanned',
        message: 'This PDF appears to contain scanned images without selectable text.',
        actionHint: 'Run OCR in your PDF viewer or paste the instructions directly.',
      };
    }
    return {
      ok: false,
      code: 'empty',
      message: 'This PDF contains no selectable text.',
      actionHint: 'Paste the instructions directly or open a text-based PDF, TXT, or Markdown file.',
    };
  }

  const joined = joinPagesWithOffsets(pageTexts);
  if (joined.text.length > limits.maxTextChars) {
    return {
      ok: false,
      code: 'oversized',
      message: `Extracted PDF text is too large (${joined.text.length.toLocaleString()} characters; limit is ${limits.maxTextChars.toLocaleString()}).`,
      actionHint: 'Import fewer pages at a time or paste only the section you need.',
    };
  }

  const warnings: IntakeWarning[] = uncertainOrder
    ? [
        {
          code: 'uncertain-reading-order',
          message: 'PDF reading order may be uncertain. Check the extracted text and line order before decoding.',
        },
      ]
    : [];

  return {
    ok: true,
    document: {
      text: joined.text,
      kind: 'pdf-text',
      pageOffsets: joined.pageOffsets,
      ...(options.fileName ? { fileName: options.fileName } : {}),
    },
    warnings,
    uncertainOrder,
  };
}

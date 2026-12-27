import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyIntakeResult,
  createInitialIntakeState,
  createRouterSampleDocument,
  extractPdfInWorker,
  extractPdfText,
  ingestDocument,
  loadRouterSample,
  restoreOriginalDocument,
  splitDocumentPages,
  updateExtractedText,
} from './index.ts';

async function deflateBytes(input: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate');
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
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

async function buildSyntheticPdf(
  pages: readonly (string | Uint8Array)[],
  options: {
    encrypted?: boolean;
    compress?: boolean;
    extraObjects?: readonly string[];
  } = {},
): Promise<Uint8Array> {
  const objects: Array<{ id: number; body: string | Uint8Array }> = [];
  const pageIds: number[] = [];
  let nextId = 3;

  for (const pageContent of pages) {
    const contentId = nextId++;
    const pageId = nextId++;
    pageIds.push(pageId);

    const rawBytes =
      typeof pageContent === 'string'
        ? new TextEncoder().encode(pageContent)
        : pageContent;

    if (options.compress) {
      const compressed = await deflateBytes(rawBytes);
      const header = new TextEncoder().encode(
        `<< /Length ${compressed.byteLength} /Filter /FlateDecode >>\nstream\n`,
      );
      const footer = new TextEncoder().encode('\nendstream');
      const combined = new Uint8Array(header.length + compressed.length + footer.length);
      combined.set(header, 0);
      combined.set(compressed, header.length);
      combined.set(footer, header.length + compressed.length);
      objects.push({ id: contentId, body: combined });
    } else {
      const streamText = new TextDecoder('latin1').decode(rawBytes);
      objects.push({
        id: contentId,
        body: `<< /Length ${rawBytes.byteLength} >>\nstream\n${streamText}\nendstream`,
      });
    }

    objects.push({
      id: pageId,
      body: `<< /Type /Page /Parent 2 0 R /Contents ${contentId} 0 R >>`,
    });
  }

  if (options.extraObjects) {
    for (const extra of options.extraObjects) {
      objects.push({ id: nextId++, body: extra });
    }
  }

  const allObjects: Array<{ id: number; body: string | Uint8Array }> = [
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    {
      id: 2,
      body: `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`,
    },
    ...objects,
  ];

  const chunks: Uint8Array[] = [new TextEncoder().encode('%PDF-1.4\n')];
  for (const obj of allObjects) {
    chunks.push(new TextEncoder().encode(`${obj.id} 0 obj\n`));
    chunks.push(typeof obj.body === 'string' ? new TextEncoder().encode(obj.body) : obj.body);
    chunks.push(new TextEncoder().encode('\nendobj\n'));
  }

  const trailer = options.encrypted
    ? 'trailer\n<< /Root 1 0 R /Encrypt 99 0 R >>\n%%EOF\n'
    : 'trailer\n<< /Root 1 0 R >>\n%%EOF\n';
  chunks.push(new TextEncoder().encode(trailer));

  const totalLength = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

test('router sample opens offline with 2 pages and original technical content', () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => {
    throw new Error('Network access is forbidden for offline sample');
  }) as typeof fetch;

  try {
    const result = loadRouterSample();
    if (!result.ok) assert.fail(result.message);
    const doc = result.document;
    assert.equal(doc.kind, 'markdown');
    assert.equal(doc.pageOffsets.length, 2);
    assert.equal(doc.pageOffsets[0], 0);
    assert.ok(doc.pageOffsets[1] > 0);

    const pages = splitDocumentPages(doc);
    assert.equal(pages.length, 2);
    assert.match(pages[0], /Placement and Physical Connections/);
    assert.match(pages[1], /Wireless Security and Device Check/);
    assert.equal(/lorem ipsum/i.test(doc.text), false);

    const direct = createRouterSampleDocument();
    assert.equal(direct.text, doc.text);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('two-page TXT and Markdown retain ordered lines and page boundaries', async () => {
  const twoPageText = 'Page 1 Line A\r\nPage 1 Line B\fPage 2 Line C\r\nPage 2 Line D';
  const txtResult = await ingestDocument({
    name: 'manual.txt',
    mimeType: 'text/plain',
    text: twoPageText,
  });

  if (!txtResult.ok) assert.fail(txtResult.message);
  assert.equal(txtResult.document.kind, 'plain-text');
  assert.equal(txtResult.document.pageOffsets.length, 2);
  const txtPages = splitDocumentPages(txtResult.document);
  assert.deepEqual(txtPages, ['Page 1 Line A\nPage 1 Line B', 'Page 2 Line C\nPage 2 Line D']);

  const mdResult = await ingestDocument({
    name: 'guide.md',
    mimeType: 'text/markdown',
    text: '# Step 1\nConnect cable\n\n# Step 2\nPower on',
  });
  if (!mdResult.ok) assert.fail(mdResult.message);
  assert.equal(mdResult.document.kind, 'markdown');
  assert.deepEqual(mdResult.document.pageOffsets, [0]);
});

test('local PDF extractor handles FlateDecode two-page PDFs with page boundaries', async () => {
  const page1 = [
    'BT',
    '1 0 0 1 72 720 Tm',
    '(1. Plug in the power adapter.) Tj',
    '0 -20 Td',
    '[(2. Wait ) -150 (60 seconds.)] TJ',
    'ET',
  ].join('\n');

  const page2 = [
    'BT',
    '1 0 0 1 72 720 Tm',
    '(3. Open \\(http://192.168.1.1\\) in a browser.) Tj',
    '0 -20 Td',
    '<FEFF0034002E00200053006100760065002E> Tj',
    'ET',
  ].join('\n');

  const pdfBytes = await buildSyntheticPdf([page1, page2], { compress: true });
  const result = await extractPdfInWorker(pdfBytes, {
    fileName: 'setup-guide.pdf',
    disableWorker: true,
  });

  if (!result.ok) assert.fail(result.message);
  assert.equal(result.document.kind, 'pdf-text');
  assert.equal(result.document.fileName, 'setup-guide.pdf');
  assert.equal(result.document.pageOffsets.length, 2);

  const pages = splitDocumentPages(result.document);
  assert.equal(pages.length, 2);
  assert.equal(pages[0], '1. Plug in the power adapter.\n2. Wait 60 seconds.');
  assert.equal(pages[1], '3. Open (http://192.168.1.1) in a browser.\n4. Save.');
});

test('PDF extractor sorts out-of-order stream runs into physical reading order and flags uncertainOrder', async () => {
  const outOfOrderPage = [
    'BT',
    '1 0 0 1 72 600 Tm',
    '(Second line visually) Tj',
    '1 0 0 1 72 720 Tm',
    '(First line visually) Tj',
    'ET',
  ].join('\n');

  const pdfBytes = await buildSyntheticPdf([outOfOrderPage]);
  const result = await extractPdfText(pdfBytes, { fileName: 'columns.pdf' });

  if (!result.ok) assert.fail(result.message);
  assert.equal(result.uncertainOrder, true);
  assert.equal(result.warnings[0]?.code, 'uncertain-reading-order');
  assert.equal(result.document.text, 'First line visually\nSecond line visually');
});

test('empty, scanned, locked, malformed, oversized, and unsupported inputs give actionable feedback without replacing good content', async () => {
  let session = createInitialIntakeState();
  session = applyIntakeResult(session, loadRouterSample());
  assert.ok(session.currentDocument);
  const goodText = session.currentDocument.text;

  // 1. Empty text
  const emptyRes = await ingestDocument({ text: '   \n\t  ' });
  if (emptyRes.ok) assert.fail('Expected empty input to fail');
  assert.equal(emptyRes.code, 'empty');
  assert.ok(emptyRes.actionHint.length > 0);
  session = applyIntakeResult(session, emptyRes);
  assert.equal(session.currentDocument?.text, goodText);
  assert.equal(session.error?.code, 'empty');

  // 2. Scanned PDF (image XObject + Do, no text)
  const scannedPdf = await buildSyntheticPdf(['q 100 0 0 100 0 0 cm /Im1 Do Q'], {
    extraObjects: ['<< /Type /XObject /Subtype /Image /Width 10 /Height 10 >>'],
  });
  const scannedRes = await ingestDocument({ name: 'scan.pdf', bytes: scannedPdf });
  if (scannedRes.ok) assert.fail('Expected scanned PDF to fail');
  assert.equal(scannedRes.code, 'scanned');
  session = applyIntakeResult(session, scannedRes);
  assert.equal(session.currentDocument?.text, goodText);
  assert.equal(session.error?.code, 'scanned');

  // 3. Locked / encrypted PDF
  const lockedPdf = await buildSyntheticPdf(['BT (Secret) Tj ET'], { encrypted: true });
  const lockedRes = await ingestDocument({ name: 'locked.pdf', bytes: lockedPdf });
  if (lockedRes.ok) assert.fail('Expected locked PDF to fail');
  assert.equal(lockedRes.code, 'locked');
  session = applyIntakeResult(session, lockedRes);
  assert.equal(session.currentDocument?.text, goodText);
  assert.equal(session.error?.code, 'locked');

  // 4. Malformed PDF & binary noise text
  const malformedPdf = new TextEncoder().encode('NOT-A-PDF-HEADER-AT-ALL');
  const malformedRes = await ingestDocument({ name: 'broken.pdf', bytes: malformedPdf });
  if (malformedRes.ok) assert.fail('Expected malformed PDF to fail');
  assert.equal(malformedRes.code, 'malformed');
  session = applyIntakeResult(session, malformedRes);
  assert.equal(session.currentDocument?.text, goodText);

  const binaryTxtRes = await ingestDocument({
    name: 'binary.txt',
    text: 'hello\u0000\u0001\u0002world',
  });
  if (binaryTxtRes.ok) assert.fail('Expected binary text to fail');
  assert.equal(binaryTxtRes.code, 'malformed');

  // 5. Oversized text & oversized PDF
  const oversizedTextRes = await ingestDocument(
    { text: 'A'.repeat(200) },
    { limits: { maxTextChars: 100 } },
  );
  if (oversizedTextRes.ok) assert.fail('Expected oversized text to fail');
  assert.equal(oversizedTextRes.code, 'oversized');

  const oversizedPdfRes = await extractPdfText(
    await buildSyntheticPdf(['BT (Hello) Tj ET', 'BT (World) Tj ET']),
    { limits: { maxPdfPages: 1 } },
  );
  if (oversizedPdfRes.ok) assert.fail('Expected oversized PDF to fail');
  assert.equal(oversizedPdfRes.code, 'oversized');
  session = applyIntakeResult(session, oversizedPdfRes);
  assert.equal(session.currentDocument?.text, goodText);

  // 6. Unsupported file extension
  const unsupportedRes = await ingestDocument({ name: 'diagram.png', text: 'irrelevant' });
  if (unsupportedRes.ok) assert.fail('Expected unsupported file to fail');
  assert.equal(unsupportedRes.code, 'unsupported');
  session = applyIntakeResult(session, unsupportedRes);
  assert.equal(session.currentDocument?.text, goodText);
});

test('editable extracted text preserves original document and supports restore', () => {
  let session = applyIntakeResult(createInitialIntakeState(), loadRouterSample());
  const originalText = session.originalDocument?.text ?? '';

  session = updateExtractedText(session, '1. Custom edited step');
  assert.equal(session.isEdited, true);
  assert.equal(session.currentDocument?.text, '1. Custom edited step');
  assert.equal(session.originalDocument?.text, originalText);

  session = restoreOriginalDocument(session);
  assert.equal(session.isEdited, false);
  assert.equal(session.currentDocument?.text, originalText);
});

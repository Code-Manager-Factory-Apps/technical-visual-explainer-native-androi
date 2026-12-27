import type { ExportFile, ExportPort } from '../contracts/platform';
import type { ExplainerScene, PageScene, Rect, TextRun } from '../contracts/scene';

/** Font data is embedded as a TrueType FontFile2 in exported PDFs. */
export interface ExportFont {
  readonly family: string;
  readonly bytes: Uint8Array;
}

export interface ExportOptions {
  readonly font: ExportFont;
  readonly dpi?: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (page: number, total: number) => void;
}

export interface ExportedPages {
  readonly pdf: ExportFile;
  readonly pngs: readonly ExportFile[];
}

export function exportPdf(scene: ExplainerScene, font: ExportFont, signal?: AbortSignal): ExportFile {
  if (!scene.pages.length) throw new Error('There are no pages to export.');
  checkAbort(signal);
  const parsedFont = parseFont(font.bytes);
  const objects: Uint8Array[] = [];
  const reserve = () => { objects.push(new Uint8Array()); return objects.length; };
  const put = (id: number, body: string | Uint8Array) => { objects[id - 1] = typeof body === 'string' ? bytes(body) : body; };
  const catalogId = reserve();
  const pagesId = reserve();
  const fontFileId = reserve();
  const descriptorId = reserve();
  const cidFontId = reserve();
  const unicodeMapId = reserve();
  const type0Id = reserve();
  const pageIds: number[] = [];
  const pageRefs: string[] = [];

  put(fontFileId, stream(`/Length1 ${font.bytes.byteLength}`, font.bytes));
  put(descriptorId, `<< /Type /FontDescriptor /FontName /EmbeddedExplainerFont /Flags 32 /FontBBox [${parsedFont.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${parsedFont.ascent} /Descent ${parsedFont.descent} /CapHeight ${parsedFont.ascent} /StemV 80 /FontFile2 ${fontFileId} 0 R >>`);

  const used = collectCharacters(scene);
  const cidMap = new Uint8Array((used.max + 1) * 2);
  const widths: string[] = [];
  const unicodeEntries: string[] = [];
  for (const cp of used.points) {
    const gid = parsedFont.glyph(cp);
    cidMap[cp * 2] = gid >> 8; cidMap[cp * 2 + 1] = gid & 255;
    widths.push(`${cp} [${Math.round(parsedFont.width(gid) * 1000 / parsedFont.unitsPerEm)}]`);
    unicodeEntries.push(`<${hex4(cp)}> <${unicodeHex(cp)}>`);
  }
  const cidMapId = reserve();
  put(cidMapId, stream('', cidMap));
  put(cidFontId, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /EmbeddedExplainerFont /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /DW 1000 /W [${widths.join(' ')}] /CIDToGIDMap ${cidMapId} 0 R >>`);
  put(unicodeMapId, stream('', bytes(toUnicodeCMap(unicodeEntries))));
  put(type0Id, `<< /Type /Font /Subtype /Type0 /BaseFont /EmbeddedExplainerFont /Encoding /Identity-H /DescendantFonts [${cidFontId} 0 R] /ToUnicode ${unicodeMapId} 0 R >>`);

  scene.pages.forEach((page, index) => {
    checkAbort(signal);
    const contentId = reserve();
    const pageId = reserve();
    pageIds.push(pageId);
    const content = pageContent(page, index + 1, scene.pages.length, parsedFont, signal);
    put(contentId, stream('', bytes(content)));
    put(pageId, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 ${type0Id} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageRefs.push(`${pageId} 0 R`);
  });
  put(pagesId, `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageRefs.join(' ')}] >>`);
  put(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const pdf = serializePdf(objects, catalogId);
  return { name: `${safeName(scene.projectId)}.pdf`, mimeType: 'application/pdf', bytes: pdf };
}

export async function exportPngs(scene: ExplainerScene, font: ExportFont, options: Pick<ExportOptions, 'dpi' | 'signal' | 'onProgress'> = {}): Promise<ExportFile[]> {
  const dpi = options.dpi ?? 300;
  if (!Number.isFinite(dpi) || dpi < 72 || dpi > 1200) throw new Error('PNG resolution must be between 72 and 1200 dpi.');
  checkAbort(options.signal);
  const face = new FontFace(font.family, fontBuffer(font.bytes));
  await face.load();
  document.fonts.add(face);
  const files: ExportFile[] = [];
  for (let i = 0; i < scene.pages.length; i += 1) {
    checkAbort(options.signal);
    const page = scene.pages[i];
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(page.width * dpi / 72);
    canvas.height = Math.round(page.height * dpi / 72);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This device could not create an image canvas.');
    drawCanvasPage(ctx, page, font.family, dpi / 72, i + 1, scene.pages.length);
    const blob = await canvasBlob(canvas, options.signal);
    checkAbort(options.signal);
    files.push({ name: `${safeName(scene.projectId)}-${String(i + 1).padStart(2, '0')}.png`, mimeType: 'image/png', bytes: blob });
    options.onProgress?.(i + 1, scene.pages.length);
  }
  return files;
}

/** Render and route each finished artifact through the platform's save/share port. */
export async function exportAndSave(scene: ExplainerScene, port: ExportPort, options: ExportOptions): Promise<ExportedPages> {
  checkAbort(options.signal);
  const pdf = exportPdf(scene, options.font, options.signal);
  options.onProgress?.(0, scene.pages.length);
  const pngs = await exportPngs(scene, options.font, options);
  checkAbort(options.signal);
  await port.download(pdf);
  for (const png of pngs) { checkAbort(options.signal); await port.download(png); }
  return { pdf, pngs };
}

export async function shareExport(file: ExportFile, port: ExportPort): Promise<'shared' | 'unavailable' | 'cancelled'> {
  return port.share ? port.share(file) : 'unavailable';
}

function pageContent(page: PageScene, pageNo: number, pageCount: number, font: ParsedFont, signal?: AbortSignal): string {
  const out: string[] = ['q', `${rgb(page.background)} rg`, `0 0 ${num(page.width)} ${num(page.height)} re f`, 'Q'];
  for (const path of page.paths) {
    checkAbort(signal);
    if (!path.points.length) continue;
    out.push('q', `${rgb(path.color)} RG`, `${num(path.width)} w`, path.dashed ? '[3 2] 0 d' : '[] 0 d');
    out.push(`${num(path.points[0].x)} ${num(page.height - path.points[0].y)} m`);
    for (const point of path.points.slice(1)) out.push(`${num(point.x)} ${num(page.height - point.y)} l`);
    out.push('S', 'Q');
  }
  for (const icon of page.icons) {
    out.push('q', `${rgb(icon.color)} RG`, `1.4 w`, ...rectPath(icon.bounds, page.height), 'S', 'Q');
  }
  for (const run of page.textRuns) {
    checkAbort(signal);
    out.push(textCommand(run, page.height, font));
  }
  out.push('q', '0.38 0.42 0.46 rg', 'BT', '/F1 8 Tf', `1 0 0 1 ${num(page.width - 42)} 12 Tm`, `<${hex4(0x2022)}${hex4(pageNo)}${hex4(0x2f)}${hex4(pageCount)}> Tj`, 'ET', 'Q');
  return out.join('\n');
}

function drawCanvasPage(ctx: CanvasRenderingContext2D, page: PageScene, family: string, scale: number, pageNo: number, pageCount: number): void {
  ctx.save(); ctx.scale(scale, scale); ctx.fillStyle = page.background; ctx.fillRect(0, 0, page.width, page.height);
  for (const path of page.paths) {
    if (!path.points.length) continue;
    ctx.beginPath(); ctx.strokeStyle = path.color; ctx.lineWidth = path.width; ctx.setLineDash(path.dashed ? [3, 2] : []);
    ctx.moveTo(path.points[0].x, path.points[0].y);
    for (const p of path.points.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const icon of page.icons) {
    ctx.strokeStyle = icon.color; ctx.lineWidth = 1.4; ctx.strokeRect(icon.bounds.x, icon.bounds.y, icon.bounds.width, icon.bounds.height);
  }
  for (const run of page.textRuns) drawCanvasText(ctx, run, family);
  ctx.fillStyle = '#626b75'; ctx.font = `8px "${family}"`; ctx.textAlign = 'right'; ctx.fillText(`• ${pageNo}/${pageCount}`, page.width - 42, page.height - 12);
  ctx.restore();
}

function drawCanvasText(ctx: CanvasRenderingContext2D, run: TextRun, family: string): void {
  ctx.fillStyle = run.color; ctx.font = `${run.fontWeight} ${run.fontSize}px "${family}"`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const words = run.text.split(/\s+/); let line = ''; let y = run.position.y;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > run.maxWidth) { ctx.fillText(line, run.position.x, y); y += run.fontSize * 1.25; line = word; }
    else line = next;
  }
  if (line) ctx.fillText(line, run.position.x, y);
}

interface ParsedFont { unitsPerEm: number; ascent: number; descent: number; bbox: number[]; glyph(cp: number): number; width(gid: number): number }
function parseFont(data: Uint8Array): ParsedFont {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (p: number) => view.getUint16(p, false); const i16 = (p: number) => view.getInt16(p, false); const u32 = (p: number) => view.getUint32(p, false);
  if (data.byteLength < 12 || u32(0) !== 0x00010000) throw new Error('PDF export needs a valid TrueType font file.');
  const tableCount = u16(4); const tables = new Map<string, number>();
  for (let i = 0; i < tableCount; i++) { const p = 12 + i * 16; tables.set(String.fromCharCode(data[p], data[p+1], data[p+2], data[p+3]), u32(p+8)); }
  const head = needTable(tables, 'head'); const hhea = needTable(tables, 'hhea'); const maxp = needTable(tables, 'maxp'); const hmtx = needTable(tables, 'hmtx'); const cmap = needTable(tables, 'cmap');
  const unitsPerEm = u16(head + 18); const bbox = [i16(head + 36), i16(head + 38), i16(head + 40), i16(head + 42)];
  const ascent = i16(hhea + 4); const descent = i16(hhea + 6); const numMetrics = u16(hhea + 34); const glyphCount = u16(maxp + 4);
  const widths = new Uint16Array(glyphCount); let last = 0;
  for (let i = 0; i < glyphCount; i++) { if (i < numMetrics) last = u16(hmtx + i * 4); widths[i] = last; }
  const cmapPos = cmap; const count = u16(cmapPos + 2); let chosen = -1; let chosenFmt = 0;
  for (let i = 0; i < count; i++) { const p = cmapPos + u32(cmapPos + 4 + i * 8); const fmt = u16(p); if (fmt === 12 || fmt === 4) { if (fmt > chosenFmt) { chosen = p; chosenFmt = fmt; } } }
  if (chosen < 0) throw new Error('The selected font has no supported Unicode character map.');
  const glyph = (cp: number): number => {
    if (chosenFmt === 12) { const groups = u32(chosen + 12); let lo = 0; let hi = groups - 1; while (lo <= hi) { const mid = (lo + hi) >>> 1; const p = chosen + 16 + mid * 12; const start = u32(p); const end = u32(p + 4); if (cp < start) hi = mid - 1; else if (cp > end) lo = mid + 1; else return (u32(p + 8) + cp - start) & 0xffff; } return 0; }
    if (cp > 0xffff) return 0;
    const segCount = u16(chosen + 6) / 2; const endBase = chosen + 14; const startBase = endBase + segCount * 2 + 2; const deltaBase = startBase + segCount * 2; const rangeBase = deltaBase + segCount * 2;
    for (let i = 0; i < segCount; i++) { const end = u16(endBase + i * 2); if (cp > end) continue; const start = u16(startBase + i * 2); if (cp < start) return 0; const delta = i16(deltaBase + i * 2); const roPos = rangeBase + i * 2; const ro = u16(roPos); if (ro === 0) return (cp + delta) & 0xffff; const gp = roPos + ro + (cp - start) * 2; const raw = u16(gp); return raw ? (raw + delta) & 0xffff : 0; }
    return 0;
  };
  return { unitsPerEm, ascent, descent, bbox, glyph, width: (gid) => widths[gid] ?? widths[0] };
}

function textCommand(run: TextRun, height: number, font: ParsedFont): string {
  const color = rgb(run.color);
  const lines = wrapText(run.text, run.maxWidth, (text) => fontTextWidth(text, run.fontSize, font));
  const commands = lines.map((line, index) => {
    const encoded = [...line].map((c) => hex4(c.codePointAt(0) ?? 0)).join('');
    const bold = run.fontWeight >= 600 ? `${color} RG 0.25 w 2 Tr ` : '';
    return `BT /F1 ${num(run.fontSize)} Tf ${bold}1 0 0 1 ${num(run.position.x)} ${num(height - run.position.y + index * run.fontSize * 1.25)} Tm <${encoded}> Tj ET`;
  });
  return `q ${color} rg ${commands.join(' ')} Q`;
}
function rectPath(r: Rect, height: number): string[] { return [`${num(r.x)} ${num(height-r.y-r.height)} ${num(r.width)} ${num(r.height)} re`]; }
function collectCharacters(scene: ExplainerScene): { points: number[]; max: number } { const set = new Set<number>([0x20, 0x2f, 0x2022]); for (let cp=0x30;cp<=0x39;cp++) set.add(cp); for (const page of scene.pages) for (const run of page.textRuns) for (const c of run.text) { const cp = c.codePointAt(0) ?? 32; if (cp > 0xffff) throw new Error('PDF export currently supports BMP characters only; remove emoji or use a text variant.'); set.add(cp); } const points = [...set].sort((a,b)=>a-b); return { points, max: points.at(-1) ?? 32 }; }
function toUnicodeCMap(entries: string[]): string { const batches: string[] = []; for (let i = 0; i < entries.length; i += 100) batches.push(`${Math.min(100, entries.length-i)} beginbfchar\n${entries.slice(i,i+100).join('\n')}\nendbfchar`); return `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /ExplainerUnicode def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${batches.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`; }
function serializePdf(objects: Uint8Array[], root: number): Uint8Array { const parts: Uint8Array[] = [bytes('%PDF-1.7\n%âãÏÓ\n')]; const offsets = [0]; let length = parts[0].length; objects.forEach((body, i) => { offsets.push(length); const chunk = concat([bytes(`${i+1} 0 obj\n`), body, bytes('\nendobj\n')]); parts.push(chunk); length += chunk.length; }); const xrefAt = length; let xref = `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`; for (let i=1;i<offsets.length;i++) xref += `${String(offsets[i]).padStart(10,'0')} 00000 n \n`; parts.push(bytes(`${xref}trailer\n<< /Size ${objects.length+1} /Root ${root} 0 R >>\nstartxref\n${xrefAt}\n%%EOF`)); return concat(parts); }
function stream(extra: string, contents: Uint8Array): Uint8Array { return concat([bytes(`<< ${extra} /Length ${contents.length} >>\nstream\n`), contents, bytes('\nendstream')]); }
function canvasBlob(canvas: HTMLCanvasElement, signal?: AbortSignal): Promise<Blob> { return new Promise((resolve,reject) => { if (signal?.aborted) return reject(abortError()); const aborted=()=>reject(abortError()); signal?.addEventListener('abort',aborted,{once:true}); canvas.toBlob((blob)=>{signal?.removeEventListener('abort',aborted); if (!blob) reject(new Error('PNG encoding failed.')); else resolve(blob);},'image/png'); }); }
function needTable(tables: Map<string,number>, name: string): number { const pos=tables.get(name); if (pos===undefined) throw new Error(`The font is missing its ${name} table.`); return pos; }
function checkAbort(signal?: AbortSignal): void { if (signal?.aborted) throw abortError(); }
function abortError(): DOMException { return new DOMException('Export cancelled.', 'AbortError'); }
function safeName(value: string): string { return value.replace(/[^a-z0-9_-]+/gi,'-').replace(/^-|-$/g,'') || 'explainer'; }
function num(n:number): string { return Number.isFinite(n) ? String(Math.round(n*1000)/1000) : '0'; }
function rgb(color:string): string { const m=color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i); if (m) { const h=m[1].length===3 ? [...m[1]].map(c=>c+c).join('') : m[1]; return `${parseInt(h.slice(0,2),16)/255} ${parseInt(h.slice(2,4),16)/255} ${parseInt(h.slice(4,6),16)/255}`; } const c=color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i); return c ? `${+c[1]/255} ${+c[2]/255} ${+c[3]/255}` : '0 0 0'; }
function bytes(s:string):Uint8Array{return new TextEncoder().encode(s);}
function concat(parts:Uint8Array[]):Uint8Array{const length=parts.reduce((n,p)=>n+p.length,0);const out=new Uint8Array(length);let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;}
function hex4(n:number):string{return n.toString(16).padStart(4,'0').toUpperCase();}
function unicodeHex(n:number):string{return hex4(n);}
function fontBuffer(data:Uint8Array):ArrayBuffer{const copy=new ArrayBuffer(data.byteLength);new Uint8Array(copy).set(data);return copy;}
function fontTextWidth(text:string,size:number,font:ParsedFont):number{return [...text].reduce((sum,c)=>sum+font.width(font.glyph(c.codePointAt(0)??32))*size/font.unitsPerEm,0);}
function wrapText(text:string,maxWidth:number,width:(text:string)=>number):string[]{const lines:string[]=[];for(const paragraph of text.split('\n')){let line='';for(const word of paragraph.split(/\s+/)){const next=line?`${line} ${word}`:word;if(line&&width(next)>maxWidth){lines.push(line);line=word;}else line=next;}lines.push(line);}return lines.length?lines:[''];}

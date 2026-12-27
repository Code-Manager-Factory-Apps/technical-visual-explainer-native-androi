import type {
  Outline,
  OutlineEdge,
  OutlineSection,
  OutlineStep,
  OutlineTerm,
  OutlineWarning,
  SourceDocument,
  SourceSpan,
} from '../contracts/project';

export interface DecodedStep extends OutlineStep {
  /** ID of the immediately enclosing numbered step, when this is nested. */
  readonly parentId?: string;
  /** Original numbering token, retained so 9 is never confused with 10. */
  readonly numberToken?: string;
}

export interface DecodedQuantity {
  readonly text: string;
  readonly sourceSpan: SourceSpan;
}

export interface DecodedSection extends OutlineSection {
  readonly sourceSpan: SourceSpan;
}

export interface DecodedEdge extends OutlineEdge {
  readonly sourceSpan?: SourceSpan;
}

export interface DecodeReviewFlag {
  readonly id: string;
  readonly kind: 'ambiguous-branch';
  readonly message: string;
  readonly sourceSpan: SourceSpan;
}

export interface DecodedOutline extends Outline {
  readonly sections: readonly DecodedSection[];
  readonly steps: readonly DecodedStep[];
  readonly edges: readonly DecodedEdge[];
  readonly quantityReferences: readonly DecodedQuantity[];
  readonly reviewFlags: readonly DecodeReviewFlag[];
  readonly suggestedFormat: 'infographic' | 'flowchart' | 'steps' | 'cheat-sheet';
  readonly titleSourceSpan?: SourceSpan;
}

interface Line { text: string; start: number; end: number; }
interface MutableStep extends DecodedStep { sectionIndex: number; }

const STEP_MARKER = /^\s*(?:(\d+(?:\.\d+)*)([.)])|([A-Za-z])[.)]|([-*+]))\s+(.*)$/;
const unit = '(?:%|°\\s*[CF]|(?:milli|micro|kilo)?(?:met(?:er|re)s?|cm|mm|km|in(?:ch(?:es)?)?|ft|feet|s(?:ec(?:ond)?s?)?|ms|min(?:ute)?s?|h(?:ou)?rs?|days?|g|kg|mg|lb|lbs|oz|L|mL|V|mV|A|mA|W|kW|Hz|kHz|MB|GB|°)(?:\\s*\\/\\s*[A-Za-z]+)?)';
const quantityPattern = new RegExp(`(?<![\\p{L}\\p{N}_])\\d+(?:\\.\\d+)?\\s*${unit}?(?:\\s*(?:-|–|—|to|through)\\s*\\d+(?:\\.\\d+)?\\s*${unit}?)?`, 'giu');

function linesOf(text: string): Line[] {
  const result: Line[] = [];
  const re = /[^\n]*(?:\n|$)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) && match[0].length) {
    const raw = match[0];
    const value = raw.replace(/\r?\n$/, '');
    result.push({ text: value, start: match.index, end: match.index + value.length });
    if (re.lastIndex >= text.length) break;
  }
  return result;
}

const span = (start: number, end: number): SourceSpan => ({ start, end });
const idAt = (kind: string, offset: number): string => `${kind}-${offset}`;
const clean = (value: string): string => value.trim().replace(/\s+/g, ' ');
const isHeading = (line: string): boolean => /^\s{0,3}#{1,6}\s+\S/.test(line) ||
  (/^\s*[^\n]{2,80}\s*$/.test(line) && !STEP_MARKER.test(line) && /^[A-Z0-9][A-Z0-9 &/(),:'’-]*$/.test(line.trim()));
const headingText = (line: string): string => clean(line.replace(/^\s{0,3}#{1,6}\s+/, ''));

function captionFrom(source: string): string {
  const text = clean(source.replace(/\s*\[[^\]]+\]\s*/g, ' '));
  const first = text.match(/^.*?(?:[.!?](?=\s|$)|$)/)?.[0] ?? text;
  return first.length <= 160 ? first : `${first.slice(0, 157).trimEnd()}…`;
}

function definition(line: string): { term: string; meaning: string } | undefined {
  const value = line.trim().replace(/^[-*+]\s+/, '');
  let m = value.match(/^([^:]{1,70}):\s+(.+)$/);
  if (!m) m = value.match(/^([^–—]{1,70})\s+[–—]\s+(.+)$/);
  if (!m) m = value.match(/^(.{1,70}?)\s+(?:means|is defined as)\s+(.+)$/i);
  if (!m) return undefined;
  const term = clean(m[1]);
  const meaning = clean(m[2]);
  if (!term || !meaning || /^(warning|caution|note)$/i.test(term)) return undefined;
  return { term, meaning };
}

/** Decode a source document into a conservative, source-traceable outline. */
export function decodeDocument(source: SourceDocument): DecodedOutline {
  const lines = linesOf(source.text);
  const sections: DecodedSection[] = [];
  const steps: MutableStep[] = [];
  const terms: OutlineTerm[] = [];
  const warnings: OutlineWarning[] = [];
  const quantityReferences: DecodedQuantity[] = [];
  const reviewFlags: DecodeReviewFlag[] = [];
  const lineToStep = new Map<number, MutableStep>();
  let section: DecodedSection | undefined;
  let title = '';
  let titleSourceSpan: SourceSpan | undefined;
  const stack: Array<{ depth: number; id: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.text.trim();
    if (!trimmed) continue;
    if (isHeading(line.text)) {
      const heading = headingText(line.text);
      if (!title) { title = heading; titleSourceSpan = span(line.start, line.end); }
      section = { id: idAt('section', line.start), heading, stepIds: [], sourceSpan: span(line.start, line.end) };
      sections.push(section);
      stack.length = 0;
      continue;
    }
    const marker = line.text.match(STEP_MARKER);
    if (marker) {
      if (!section) {
        section = { id: idAt('section', 0), heading: title || 'Outline', stepIds: [], sourceSpan: span(line.start, line.end) };
        sections.push(section);
      }
      const numberToken = marker[1] ?? marker[3] ?? marker[4];
      const depth = marker[1] ? marker[1].split('.').length : (marker[4] ? 2 : 1);
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
      const parentId = depth > 1 ? stack[stack.length - 1]?.id : undefined;
      const body = clean(marker[5]);
      const step: MutableStep = {
        id: idAt('step', line.start), title: captionFrom(body), caption: captionFrom(body),
        sourceSpan: span(line.start, line.end), numberToken, parentId, sectionIndex: sections.length - 1,
      };
      steps.push(step);
      lineToStep.set(i, step);
      section.stepIds.push(step.id);
      stack.push({ depth, id: step.id });
      continue;
    }
    const def = definition(trimmed);
    if (def) terms.push({ id: idAt('term', line.start), term: def.term, definition: def.meaning, sourceSpan: span(line.start, line.end) });
  }

  // Capture quantities independently so repeated values and decimal/range spelling survive.
  for (const line of lines) {
    quantityPattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = quantityPattern.exec(line.text))) {
      const text = clean(m[0]);
      if (/^\d+(?:\.\d+)?$/.test(text)) continue;
      quantityReferences.push({ text, sourceSpan: span(line.start + m.index, line.start + m.index + m[0].length) });
    }
  }

  // Warning scope runs from its marker through the paragraph, stopping at the next structural item.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/^\s*(?:⚠\s*)?(?:warning|caution)\s*[:—-]/i.test(line.text)) continue;
    let last = i;
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].text.trim() || isHeading(lines[j].text) || STEP_MARKER.test(lines[j].text) || /^\s*(?:warning|caution)\s*[:—-]/i.test(lines[j].text)) break;
      last = j;
    }
    const end = lines[last].end;
    warnings.push({ id: idAt('warning', line.start), text: clean(lines.slice(i, last + 1).map(x => x.text).join(' ')), sourceSpan: span(line.start, end) });
  }

  const edges: DecodedEdge[] = [];
  const branchSteps: Array<{ step: MutableStep; lineIndex: number; kind: 'if' | 'otherwise' | 'unless'; text: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const step = lineToStep.get(i);
    if (!step) continue;
    const body = lines[i].text.replace(STEP_MARKER, '$5').trim();
    const branch = body.match(/\b(if|otherwise|else|unless)\b[^.!?;]*/i);
    if (branch) {
      const word = branch[1].toLowerCase();
      branchSteps.push({ step, lineIndex: i, kind: word === 'otherwise' || word === 'else' ? 'otherwise' : word as 'if' | 'unless', text: clean(branch[0]) });
    }
  }
  for (let i = 0; i < steps.length - 1; i++) {
    const from = steps[i];
    const next = steps[i + 1];
    if (from.parentId === next.parentId) edges.push({ id: `edge-${from.id}-${next.id}`, from: from.id, to: next.id, kind: 'sequence' });
  }
  for (let i = 0; i < branchSteps.length; i++) {
    const current = branchSteps[i];
    const next = steps.find(s => s.sectionIndex === current.step.sectionIndex && s !== current.step && s.sourceSpan!.start > current.step.sourceSpan!.start);
    if (next) {
      const branchMatch = lines[current.lineIndex].text.match(/\b(?:if|otherwise|else|unless)\b[^.!?;]*/i);
      const branchStart = branchMatch ? lines[current.lineIndex].start + branchMatch.index! : current.step.sourceSpan!.start;
      edges.push({ id: `branch-${current.step.id}-${next.id}`, from: current.step.id, to: next.id, label: current.text, kind: 'condition', sourceSpan: span(branchStart, branchStart + (branchMatch?.[0].length ?? 0)) });
    }
    if (current.kind === 'if') {
      const hasAlternative = branchSteps.slice(i + 1).some(candidate => candidate.step.sectionIndex === current.step.sectionIndex && candidate.kind === 'otherwise');
      if (!hasAlternative) reviewFlags.push({ id: `review-${current.step.id}`, kind: 'ambiguous-branch', message: 'This conditional has no explicit otherwise path in the source.', sourceSpan: current.step.sourceSpan! });
    }
    if (current.kind === 'otherwise' && !branchSteps.slice(0, i).some(candidate => candidate.step.sectionIndex === current.step.sectionIndex && candidate.kind === 'if')) {
      reviewFlags.push({ id: `review-${current.step.id}`, kind: 'ambiguous-branch', message: 'This otherwise path has no earlier if condition in the source.', sourceSpan: current.step.sourceSpan! });
    }
  }

  const suggestedFormat = branchSteps.length ? 'flowchart' : terms.length > steps.length || (quantityReferences.length > 3 && !steps.length) ? 'cheat-sheet' : steps.length ? 'steps' : 'infographic';
  return { title: title || 'Untitled outline', titleSourceSpan, sections, steps, terms, quantities: quantityReferences.map(q => q.text), quantityReferences, warnings, edges, reviewFlags, suggestedFormat };
}


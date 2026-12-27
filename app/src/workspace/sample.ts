import type {
  Outline,
  OutlineEdge,
  OutlineSection,
  OutlineStep,
  OutlineTerm,
  OutlineWarning,
  SourceDocument,
} from '../contracts/project';

export const ROUTER_SAMPLE_TEXT = `Home Wi-Fi Router Setup Guide

1. Unpack the router and place it in an open central spot, at least 1 m away from thick walls.
2. Connect the blue WAN cable from your modem to the router WAN port until it clicks.
3. Plug in the 12V power adapter and wait 60 seconds for the status light to turn solid green.
4. If the Internet light stays amber, restart the modem and wait 45 seconds before continuing. Otherwise proceed to Step 5.
5. Join the default wireless network printed on the base label and open 192.168.1.1 in a browser.
6. Set a custom network name (SSID) and a WPA3 passphrase of at least 12 characters.
7. Save settings and test both the 2.4 GHz and 5 GHz bands on one device.

Warning: Do not unplug power while the firmware update indicator is blinking.
Warning: Keep vents uncovered to prevent overheating.

WAN: Wide Area Network port that connects your router to the internet modem.
SSID: Service Set Identifier, the public name of your Wi-Fi network.
WPA3: Wi-Fi Protected Access 3, the current wireless encryption standard.`;

export const ROUTER_SAMPLE_DOCUMENT: SourceDocument = {
  text: ROUTER_SAMPLE_TEXT,
  kind: 'plain-text',
  pageOffsets: [0],
  fileName: 'router-setup-guide.txt',
};

const QUANTITY_REGEX = /\b\d+(?:\.\d+)?\s*(?:m|cm|mm|s|sec|seconds|min|minutes|V|GHz|MHz|Mbps|Gbps|characters)\b/gi;

export function decodeSourceToOutline(source: SourceDocument): Outline {
  const lines = source.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  let title = source.fileName ? source.fileName.replace(/\.[^.]+$/, '') : 'Technical Guide';
  const steps: OutlineStep[] = [];
  const warnings: OutlineWarning[] = [];
  const terms: OutlineTerm[] = [];
  const quantitiesSet = new Set<string>();
  const conditionCandidates: Array<{ fromIndex: number; label: string; targetStepNumber?: number }> = [];

  for (const match of source.text.matchAll(QUANTITY_REGEX)) {
    quantitiesSet.add(match[0]);
  }

  let cursor = 0;
  for (const line of lines) {
    const start = source.text.indexOf(line, cursor);
    const span = start >= 0 ? { start, end: start + line.length } : undefined;
    if (start >= 0) cursor = start + line.length;

    const stepMatch = line.match(/^(\d+)[.)]\s+(.+)$/);
    if (stepMatch) {
      const body = stepMatch[2].trim();
      const shortTitle = body.split(/[.,;:]/)[0].slice(0, 48).trim() || `Step ${steps.length + 1}`;
      const stepId = `step-${steps.length + 1}`;
      steps.push({
        id: stepId,
        title: shortTitle,
        caption: body,
        sourceSpan: span,
      });

      const condMatch = body.match(/^(If\s+[^.]+)\./i);
      if (condMatch) {
        const targetMatch = body.match(/Step\s+(\d+)/i);
        conditionCandidates.push({
          fromIndex: steps.length - 1,
          label: condMatch[1].trim(),
          targetStepNumber: targetMatch ? Number(targetMatch[1]) : undefined,
        });
      }
      continue;
    }

    const warnMatch = line.match(/^(?:Warning|Caution|Danger)\s*:\s*(.+)$/i);
    if (warnMatch) {
      warnings.push({
        id: `warn-${warnings.length + 1}`,
        text: warnMatch[1].trim(),
        sourceSpan: span,
      });
      continue;
    }

    const termMatch = line.match(/^([A-Z0-9][A-Za-z0-9\s/-]{1,28}):\s+(.+)$/);
    if (termMatch) {
      terms.push({
        id: `term-${terms.length + 1}`,
        term: termMatch[1].trim(),
        definition: termMatch[2].trim(),
        sourceSpan: span,
      });
      continue;
    }

    if (steps.length === 0 && warnings.length === 0 && terms.length === 0 && line.length <= 80) {
      title = line;
    }
  }

  if (steps.length === 0 && lines.length > 0) {
    lines.slice(0, 6).forEach((line, idx) => {
      steps.push({
        id: `step-${idx + 1}`,
        title: line.slice(0, 42),
        caption: line,
      });
    });
  }

  const edges: OutlineEdge[] = [];
  for (let i = 0; i < steps.length - 1; i++) {
    edges.push({
      id: `seq-${i + 1}`,
      from: steps[i].id,
      to: steps[i + 1].id,
      kind: 'sequence',
    });
  }

  for (const cand of conditionCandidates) {
    const fromStep = steps[cand.fromIndex];
    const targetIdx =
      cand.targetStepNumber && cand.targetStepNumber >= 1 && cand.targetStepNumber <= steps.length
        ? cand.targetStepNumber - 1
        : Math.min(cand.fromIndex + 1, steps.length - 1);
    const toStep = steps[targetIdx];
    if (fromStep && toStep && fromStep.id !== toStep.id) {
      edges.push({
        id: `cond-${edges.length + 1}`,
        from: fromStep.id,
        to: toStep.id,
        label: cand.label,
        kind: 'condition',
      });
    }
  }

  const sections: OutlineSection[] =
    steps.length > 0
      ? [{ id: 'sec-1', heading: title, stepIds: steps.map((s) => s.id) }]
      : [];

  return {
    title,
    sections,
    steps,
    terms,
    quantities: Array.from(quantitiesSet),
    warnings,
    edges,
  };
}

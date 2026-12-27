export {
  DEFAULT_INTAKE_LIMITS,
  type IntakeErrorCode,
  type IntakeFailure,
  type IntakeLimits,
  type IntakeResult,
  type IntakeSessionState,
  type IntakeSuccess,
  type IntakeWarning,
  type IntakeWarningCode,
  type RawDocumentInput,
} from './types.ts';

export {
  ROUTER_SAMPLE_FILE_NAME,
  createRouterSampleDocument,
} from './router-sample.ts';

export {
  containsBinaryNoise,
  detectSourceKind,
  ingestTextInput,
  joinPagesWithOffsets,
  normalizeTextPages,
  splitDocumentPages,
  type NormalizedPages,
  type TextIntakeOptions,
} from './text-intake.ts';

export { extractPdfText, type PdfExtractOptions } from './pdf-extractor.ts';
export { extractPdfInWorker, type WorkerPdfOptions } from './pdf-worker-client.ts';

export {
  ingestBrowserFile,
  ingestDocument,
  loadRouterSample,
  type DocumentIntakeOptions,
} from './intake-pipeline.ts';

export {
  applyIntakeResult,
  clearIntakeError,
  createInitialIntakeState,
  restoreOriginalDocument,
  updateExtractedText,
} from './session.ts';

export {
  createIntakeView,
  type IntakeViewHandle,
  type IntakeViewOptions,
} from './intake-view.ts';

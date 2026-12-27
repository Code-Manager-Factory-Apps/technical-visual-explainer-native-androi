import type { PlatformPorts } from '../contracts/platform';
import type {
  ExplainerFormat,
  Outline,
  Project,
  SourceDocument,
} from '../contracts/project';
import type { ExplainerScene } from '../contracts/scene';

export type WorkspaceView = 'intake' | 'studio' | 'library' | 'share';
export type MobileStudioPane = 'outline' | 'canvas' | 'inspector';

export interface BrokenBranch {
  readonly edgeId: string;
  readonly fromStepId: string;
  readonly fromTitle: string;
  readonly missingTargetId: string;
  readonly label?: string;
}

export interface ProjectEditState {
  readonly project: Project;
  readonly stepIcons: Readonly<Record<string, string>>;
  readonly selectedStepId: string | null;
  readonly brokenBranches: readonly BrokenBranch[];
  readonly suggestedFormat: ExplainerFormat;
  readonly decodeCount: number;
  readonly dirty: boolean;
  readonly storageWarning: string | null;
}

export interface PairedDevice {
  readonly id: string;
  readonly name: string;
  readonly pairedAt: string;
  readonly transport: 'lan' | 'webrtc';
}

export interface ShareSessionState {
  readonly roomCode: string;
  readonly includeSource: boolean;
  readonly pairedDevices: readonly PairedDevice[];
  readonly lastSharedProjectTitle: string | null;
  readonly statusMessage: string;
}

export interface WorkspaceServices {
  readonly decodeSource?: (source: SourceDocument) => Outline;
  readonly buildScene?: (project: Project, stepIcons: Readonly<Record<string, string>>) => ExplainerScene;
}

export interface WorkspaceOptions {
  readonly ports: PlatformPorts;
  readonly services?: WorkspaceServices;
  readonly initialView?: WorkspaceView;
}

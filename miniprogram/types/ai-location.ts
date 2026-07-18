import type { ResolvedLocation } from './ai';

export interface AiLocationPathProposal {
  segments: string[];
}

export interface AiLocationModelResponse {
  schemaVersion: 1;
  paths: AiLocationPathProposal[];
  warnings: string[];
}

export interface ResolvedAiLocationPath {
  clientPathId: string;
  segments: string[];
  resolution: ResolvedLocation;
  warnings: string[];
  issues: string[];
}

export interface AiLocationDraft {
  id: string;
  schemaVersion: 1;
  baseDatabaseRevision: number;
  rawUserText: string;
  paths: ResolvedAiLocationPath[];
  modelWarnings: string[];
  createdAt: number;
  expiresAt: number;
}

export interface AiLocationCommitResult {
  createdLocationCount: number;
  skippedExistingCount: number;
}

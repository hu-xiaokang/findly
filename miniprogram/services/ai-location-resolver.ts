import type {
  AiLocationDraft,
  AiLocationModelResponse,
  ResolvedAiLocationPath
} from '../types/ai-location';
import type { Database } from '../types/index';
import { getDatabase } from './database';
import { resolveLocation } from './ai-resolver';
import { normalizeAiLocationDetails } from '../utils/ai-location-normalizer';

function resolvePath(
  clientPathId: string,
  inputSegments: string[],
  database: Database
): ResolvedAiLocationPath {
  const normalized = normalizeAiLocationDetails(inputSegments, null);
  const resolution = resolveLocation(normalized.segments, database);
  const issues: string[] = [];
  if (!normalized.segments.length) issues.push('位置路径不能为空');
  if (resolution.status === 'ambiguous') {
    issues.push('路径存在多个已有候选，请修改为更明确的名称');
  }
  if (resolution.status === 'missing') issues.push('位置路径不能为空');
  return {
    clientPathId,
    segments: normalized.segments,
    resolution,
    warnings: normalized.movedDetails.length
      ? [`已忽略非实体层级：${normalized.movedDetails.join('、')}`]
      : [],
    issues
  };
}

export function resolveAiLocationResponse(
  response: AiLocationModelResponse,
  rawUserText: string,
  database = getDatabase()
): AiLocationDraft {
  const seen = new Set<string>();
  const paths = response.paths
    .map((path, index) =>
      resolvePath(
        `p${index + 1}`,
        path.segments,
        database
      )
    )
    .filter((path) => {
      const key = path.segments.join('→').toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const now = Date.now();
  return {
    id: `location_draft_${now.toString(36)}_${Math.random().toString(36).slice(2, 9)}`,
    schemaVersion: 1,
    baseDatabaseRevision: database.revision,
    rawUserText,
    paths,
    modelWarnings: response.warnings,
    createdAt: now,
    expiresAt: now + 30 * 60 * 1000
  };
}

export function refreshAiLocationDraft(
  draft: AiLocationDraft,
  database = getDatabase()
): AiLocationDraft {
  return {
    ...draft,
    baseDatabaseRevision: database.revision,
    paths: draft.paths.map((path) =>
      resolvePath(
        path.clientPathId,
        path.segments,
        database
      )
    )
  };
}

export function updateAiLocationDraftPath(
  path: ResolvedAiLocationPath,
  segments: string[],
  database = getDatabase()
): ResolvedAiLocationPath {
  return resolvePath(path.clientPathId, segments, database);
}

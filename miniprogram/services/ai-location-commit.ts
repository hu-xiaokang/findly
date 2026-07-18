import type {
  AiLocationCommitResult,
  AiLocationDraft
} from '../types/ai-location';
import type { Database, LocationRecord } from '../types/index';
import { AiServiceError } from '../types/ai';
import {
  commitDatabaseSnapshot,
  getDatabase
} from './database';
import { resolveLocation } from './ai-resolver';
import { createId } from '../utils/id';
import { clearAiLocationDraft } from './ai-location-draft';

const committedDrafts = new Set<string>();

function inferType(name: string): string {
  if (/(卧室|客厅|厨房|餐厅|书房|阳台|卫生间|储物间)$/.test(name)) {
    return '房间';
  }
  if (/(抽屉)$/.test(name)) return '抽屉';
  if (/(柜|柜子|衣柜|橱柜)$/.test(name)) return '柜子';
  if (/(箱|箱子|收纳箱|行李箱|保险箱)$/.test(name)) return '箱子';
  if (/(架|架子|书架|置物架)$/.test(name)) return '架子';
  if (/(袋|袋子|文件袋)$/.test(name)) return '袋子';
  return '';
}

function createMissingPath(
  database: Database,
  segments: string[]
): number {
  const resolution = resolveLocation(segments, database);
  if (resolution.status === 'matched') return 0;
  if (resolution.status !== 'proposed_new') {
    throw new AiServiceError(
      'COMMIT_VALIDATION_FAILED',
      '仍有位置路径存在歧义'
    );
  }
  let parentId = resolution.existingParentId;
  let count = 0;
  const now = Date.now();
  resolution.proposedSegments.forEach((name) => {
    const location: LocationRecord = {
      id: createId('loc'),
      name,
      parentId,
      type: inferType(name),
      imagePath: '',
      remark: '由一句话创建位置生成',
      sortOrder: database.locations.length,
      createdAt: now,
      updatedAt: now
    };
    database.locations.push(location);
    parentId = location.id;
    count += 1;
  });
  return count;
}

export function commitAiLocationDraft(
  draft: AiLocationDraft
): AiLocationCommitResult {
  if (committedDrafts.has(draft.id)) {
    throw new AiServiceError('COMMIT_VALIDATION_FAILED', '这份草稿已经提交过了');
  }
  if (!draft.paths.length || draft.paths.some((path) => path.issues.length)) {
    throw new AiServiceError(
      'COMMIT_VALIDATION_FAILED',
      '位置草稿仍有未解决的问题'
    );
  }
  const current = getDatabase();
  if (current.revision !== draft.baseDatabaseRevision) {
    throw new AiServiceError(
      'DATABASE_CHANGED',
      '位置数据已变化，请重新检查'
    );
  }
  const next: Database = JSON.parse(JSON.stringify(current));
  let createdLocationCount = 0;
  let skippedExistingCount = 0;
  draft.paths.forEach((path) => {
    const created = createMissingPath(next, path.segments);
    createdLocationCount += created;
    if (!created) skippedExistingCount += 1;
  });
  if (!createdLocationCount) {
    committedDrafts.add(draft.id);
    clearAiLocationDraft();
    return { createdLocationCount, skippedExistingCount };
  }
  try {
    commitDatabaseSnapshot(next, current.revision);
    committedDrafts.add(draft.id);
    clearAiLocationDraft();
    return { createdLocationCount, skippedExistingCount };
  } catch (error: any) {
    if (error instanceof AiServiceError) throw error;
    if (error && error.message === 'DATABASE_REVISION_CHANGED') {
      throw new AiServiceError(
        'DATABASE_CHANGED',
        '位置数据已变化，请重新检查'
      );
    }
    throw new AiServiceError(
      'COMMIT_VALIDATION_FAILED',
      '写入失败，原有位置没有被修改'
    );
  }
}

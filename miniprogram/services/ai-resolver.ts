import type {
  AiDraft,
  AiModelResponse,
  AiProposedOperation,
  ResolvedAiOperation,
  ResolvedItem,
  ResolvedLocation
} from '../types/ai';
import type { Database, ItemRecord, LocationRecord } from '../types/index';
import { getDatabase } from './database';
import { getBreadcrumbs, locationMap } from '../utils/location';
import { inferExpiryPrecision, isValidExpiryDate } from '../utils/expiry';
import { normalizeAiLocationDetails } from '../utils/ai-location-normalizer';
import {
  inferItemCategory,
  inferItemImportance,
  inferTrackingMode,
  normalizeStockLevel,
  prefersLocationOnlyTracking
} from '../utils/item';

function normalizeName(value: string): string {
  return String(value || '')
    .toLocaleLowerCase()
    .replace(/[的\s→>-]+/g, '')
    .replace(/[，,。.!！?？、]/g, '');
}

function looselyEqualName(left: string, right: string): boolean {
  const normalizedLeft = normalizeName(left);
  const normalizedRight = normalizeName(right);
  if (normalizedLeft === normalizedRight) return true;
  if (Math.min(normalizedLeft.length, normalizedRight.length) < 2) {
    return false;
  }
  return (
    normalizedLeft.includes(normalizedRight) ||
    normalizedRight.includes(normalizedLeft)
  );
}

function locationSegments(
  location: LocationRecord,
  locations: LocationRecord[],
  locationsById = locationMap(locations)
): string[] {
  return getBreadcrumbs(
    location.id,
    locations,
    locationsById
  ).map((item) => item.name);
}

function canonicalLocationSegments(
  location: LocationRecord,
  locations: LocationRecord[],
  locationsById = locationMap(locations)
): string[] {
  return normalizeAiLocationDetails(
    getBreadcrumbs(location.id, locations, locationsById).map(
      (item) => item.name
    ),
    null
  ).segments;
}

function equalSegments(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((segment, index) => normalizeName(segment) === normalizeName(right[index]))
  );
}

function suffixMatches(path: string[], query: string[]): boolean {
  if (query.length > path.length) return false;
  return equalSegments(path.slice(path.length - query.length), query);
}

function looselyEqualSegments(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((segment, index) =>
      looselyEqualName(segment, right[index])
    )
  );
}

function looselySuffixMatches(path: string[], query: string[]): boolean {
  if (query.length > path.length) return false;
  return looselyEqualSegments(
    path.slice(path.length - query.length),
    query
  );
}

export function resolveLocation(
  segments: string[],
  database: Database
): ResolvedLocation {
  const cleanSegments = segments.map((item) => item.trim()).filter(Boolean);
  if (!cleanSegments.length) {
    return {
      status: 'missing',
      matchedLocationId: null,
      candidateLocationIds: [],
      proposedSegments: [],
      existingParentId: null
    };
  }
  const locationsById = locationMap(database.locations);
  const canonicalSegmentsById = new Map(
    database.locations.map((location) => [
      location.id,
      canonicalLocationSegments(
        location,
        database.locations,
        locationsById
      )
    ])
  );
  const canonicalSegments = (location: LocationRecord): string[] =>
    canonicalSegmentsById.get(location.id) || [];

  const fullMatches = database.locations.filter((location) =>
    equalSegments(
      canonicalSegments(location),
      cleanSegments
    )
  );
  if (fullMatches.length === 1) {
    return {
      status: 'matched',
      matchedLocationId: fullMatches[0].id,
      candidateLocationIds: [fullMatches[0].id],
      proposedSegments: [],
      existingParentId: fullMatches[0].parentId
    };
  }
  if (fullMatches.length > 1) {
    return {
      status: 'ambiguous',
      matchedLocationId: null,
      candidateLocationIds: fullMatches.map((item) => item.id),
      proposedSegments: [],
      existingParentId: null
    };
  }

  const looseFullMatches = database.locations.filter((location) =>
    looselyEqualSegments(
      canonicalSegments(location),
      cleanSegments
    )
  );
  if (looseFullMatches.length === 1) {
    return {
      status: 'matched',
      matchedLocationId: looseFullMatches[0].id,
      candidateLocationIds: [looseFullMatches[0].id],
      proposedSegments: [],
      existingParentId: looseFullMatches[0].parentId
    };
  }
  if (looseFullMatches.length > 1) {
    return {
      status: 'ambiguous',
      matchedLocationId: null,
      candidateLocationIds: looseFullMatches.map((item) => item.id),
      proposedSegments: [],
      existingParentId: null
    };
  }

  const suffixCandidates = database.locations.filter((location) =>
    suffixMatches(
      canonicalSegments(location),
      cleanSegments
    )
  );
  if (suffixCandidates.length === 1) {
    return {
      status: 'matched',
      matchedLocationId: suffixCandidates[0].id,
      candidateLocationIds: [suffixCandidates[0].id],
      proposedSegments: [],
      existingParentId: suffixCandidates[0].parentId
    };
  }
  if (suffixCandidates.length > 1) {
    return {
      status: 'ambiguous',
      matchedLocationId: null,
      candidateLocationIds: suffixCandidates.map((item) => item.id),
      proposedSegments: [],
      existingParentId: null
    };
  }

  const looseSuffixCandidates = database.locations.filter((location) =>
    looselySuffixMatches(
      canonicalSegments(location),
      cleanSegments
    )
  );
  if (looseSuffixCandidates.length === 1) {
    return {
      status: 'matched',
      matchedLocationId: looseSuffixCandidates[0].id,
      candidateLocationIds: [looseSuffixCandidates[0].id],
      proposedSegments: [],
      existingParentId: looseSuffixCandidates[0].parentId
    };
  }
  if (looseSuffixCandidates.length > 1) {
    return {
      status: 'ambiguous',
      matchedLocationId: null,
      candidateLocationIds: looseSuffixCandidates.map((item) => item.id),
      proposedSegments: [],
      existingParentId: null
    };
  }

  let parents: Array<string | null> = [null];
  let matchedCount = 0;
  for (const segment of cleanSegments) {
    const exactMatches = database.locations.filter(
      (location) =>
        parents.includes(location.parentId) &&
        normalizeName(location.name) === normalizeName(segment)
    );
    const matches = exactMatches.length
      ? exactMatches
      : database.locations.filter(
          (location) =>
            parents.includes(location.parentId) &&
            looselyEqualName(location.name, segment)
        );
    if (!matches.length) break;
    matchedCount += 1;
    parents = matches.map((item) => item.id);
  }

  if (parents.length > 1 && matchedCount < cleanSegments.length) {
    return {
      status: 'ambiguous',
      matchedLocationId: null,
      candidateLocationIds: parents.filter(
        (id): id is string => Boolean(id)
      ),
      proposedSegments: cleanSegments.slice(matchedCount),
      existingParentId: null
    };
  }

  return {
    status: 'proposed_new',
    matchedLocationId: null,
    candidateLocationIds: [],
    proposedSegments: cleanSegments.slice(matchedCount),
    existingParentId:
      parents.length === 1 && parents[0] ? parents[0] : null
  };
}

function resolveItem(
  operation: AiProposedOperation,
  database: Database
): ResolvedItem {
  if (operation.type === 'add_item') {
    return {
      status: 'not_needed',
      selectedItemId: null,
      candidateItemIds: []
    };
  }
  let candidates = database.items.filter(
    (item) =>
      (operation.type === 'reopen_item'
        ? item.status !== 'active'
        : item.status === 'active') &&
      normalizeName(item.name) === normalizeName(operation.item.name)
  );
  if (operation.location && candidates.length > 1) {
    const location = resolveLocation(operation.location.segments, database);
    if (location.status === 'matched' && location.matchedLocationId) {
      const narrowed = candidates.filter(
        (item) => item.locationId === location.matchedLocationId
      );
      if (narrowed.length) candidates = narrowed;
    }
  }
  if (operation.item.qualifiers.length && candidates.length > 1) {
    const qualifiers = operation.item.qualifiers.map(normalizeName);
    const locationsById = locationMap(database.locations);
    const narrowed = candidates.filter((item) => {
      const path = locationSegments(
        database.locations.find((location) => location.id === item.locationId)!,
        database.locations,
        locationsById
      ).join(' ');
      const haystack = normalizeName(
        [path, item.remark, item.tags.join(' ')].join(' ')
      );
      return qualifiers.every((qualifier) => haystack.includes(qualifier));
    });
    if (narrowed.length) candidates = narrowed;
  }
  if (candidates.length === 1) {
    return {
      status: 'matched',
      selectedItemId: candidates[0].id,
      candidateItemIds: [candidates[0].id]
    };
  }
  return {
    status: candidates.length ? 'ambiguous' : 'missing',
    selectedItemId: null,
    candidateItemIds: candidates.map((item) => item.id)
  };
}

function findExactDuplicate(
  itemName: string,
  locationId: string | null,
  expiryDate: string,
  database: Database
): ItemRecord | null {
  if (!locationId) return null;
  const matches = database.items.filter(
    (item) =>
      item.status === 'active' &&
      normalizeName(item.name) === normalizeName(itemName) &&
      item.locationId === locationId &&
      item.expiryDate === expiryDate
  );
  return matches.length === 1 ? matches[0] : null;
}

function findSameNameOtherLocation(
  itemName: string,
  targetLocationId: string | null,
  database: Database
): ItemRecord[] {
  return database.items.filter(
    (item) =>
      item.status === 'active' &&
      normalizeName(item.name) === normalizeName(itemName) &&
      (!targetLocationId || item.locationId !== targetLocationId)
  );
}

export function recalculateOperationIssues(
  operation: ResolvedAiOperation,
  database: Database
): ResolvedAiOperation {
  const next: ResolvedAiOperation = JSON.parse(JSON.stringify(operation));
  const issues: string[] = [];
  if (!next.itemName.trim()) issues.push('物品名称不能为空');
  if (next.itemName.trim().length > 50) issues.push('物品名称最多 50 个字符');
  if (
    next.quantity !== null &&
    (!Number.isInteger(next.quantity) || next.quantity < 1 || next.quantity > 99999)
  ) {
    issues.push('数量必须是 1～99999 的整数');
  }
  if (next.quantityUnit.length > 12) issues.push('数量单位最多 12 个字符');
  if (
    next.tags.length > 8 ||
    next.tags.some((tag) => !tag.trim() || tag.trim().length > 12)
  ) {
    issues.push('标签最多 8 个，每个最多 12 个字符');
  }
  if (next.remark.length > 500) issues.push('备注最多 500 个字符');
  if (
    next.locationSegments.length > 10 ||
    next.locationSegments.some(
      (segment) => !segment.trim() || segment.trim().length > 50
    )
  ) {
    issues.push('位置最多 10 层，每层最多 50 个字符');
  }
  if (next.expiryPrecision === 'none' && next.expiryDate) {
    issues.push('未设置保质期时日期必须为空');
  }
  if (next.expiryPrecision !== 'none') {
    if (
      !isValidExpiryDate(next.expiryDate) ||
      inferExpiryPrecision(next.expiryDate) !== next.expiryPrecision
    ) {
      issues.push('保质期日期与精度不一致');
    }
  }

  if (next.type !== 'add_item') {
    const selected = next.itemResolution.selectedItemId;
    if (!selected || !database.items.some((item) => item.id === selected)) {
      issues.push(
        next.itemResolution.status === 'ambiguous'
          ? '请选择具体物品'
          : '没有匹配到需要操作的物品'
      );
    }
  }

  if (
    next.type === 'update_item' &&
    !next.quantityProvided &&
    !next.stockLevelProvided &&
    !next.tags.length &&
    !next.remarkProvided &&
    !next.expiryDate &&
    !next.locationResolution
  ) {
    issues.push('没有识别到需要更新的内容');
  }
  if (next.type === 'set_stock_level' && !next.stockLevelProvided) {
    issues.push('没有识别到余量状态');
  }

  if (next.type === 'add_item' || next.type === 'move_item') {
    if (!next.locationResolution) {
      issues.push('请确定存放位置');
    } else if (
      next.locationResolution.status === 'ambiguous' &&
      !next.locationResolution.matchedLocationId
    ) {
      issues.push('位置存在多个候选，请选择');
    } else if (
      next.locationResolution.status === 'proposed_new' &&
      !next.acceptCreateLocation
    ) {
      issues.push('请确认是否创建缺失的位置');
    } else if (next.locationResolution.status === 'missing') {
      issues.push('请确定存放位置');
    }
  }

  if (next.type === 'add_item') {
    const locationId =
      next.locationResolution &&
      next.locationResolution.status === 'matched'
        ? next.locationResolution.matchedLocationId
        : null;
    const duplicate = findExactDuplicate(
      next.itemName,
      locationId,
      next.expiryDate,
      database
    );
    next.duplicateCandidateId = duplicate ? duplicate.id : null;
    if (duplicate && !next.duplicateChoice) {
      issues.push('发现同名、同位置、同保质期物品，请选择新增或合并数量');
    }
    if (duplicate) {
      next.sameNameCandidateIds = [];
      next.sameNameSelectedItemId = null;
      next.sameNameChoice = '';
    } else {
      next.duplicateChoice = '';
      const sameNameCandidates = findSameNameOtherLocation(
        next.itemName,
        locationId,
        database
      );
      next.sameNameCandidateIds = sameNameCandidates.map((item) => item.id);
      if (
        next.sameNameSelectedItemId &&
        !next.sameNameCandidateIds.includes(next.sameNameSelectedItemId)
      ) {
        next.sameNameSelectedItemId = null;
      }
      if (
        next.sameNameCandidateIds.length === 1 &&
        !next.sameNameSelectedItemId
      ) {
        next.sameNameSelectedItemId = next.sameNameCandidateIds[0];
      }
      if (next.sameNameCandidateIds.length && !next.sameNameChoice) {
        issues.push('其他位置存在同名物品，请选择新增或移动已有物品');
      }
      if (
        next.sameNameChoice === 'move_existing' &&
        !next.sameNameSelectedItemId
      ) {
        issues.push('请选择要移动的同名物品');
      }
      if (!next.sameNameCandidateIds.length) {
        next.sameNameSelectedItemId = null;
        next.sameNameChoice = '';
      }
    }
  }
  next.issues = issues;
  return next;
}

function resolveOperation(
  operation: AiProposedOperation,
  database: Database
): ResolvedAiOperation {
  const normalizedLocation = normalizeAiLocationDetails(
    operation.location ? operation.location.segments : [],
    operation.remark
  );
  const locationResolution = operation.location
    ? resolveLocation(normalizedLocation.segments, database)
    : null;
  const itemResolution = resolveItem(operation, database);
  const selectedItem = itemResolution.selectedItemId
    ? database.items.find((item) => item.id === itemResolution.selectedItemId)
    : null;
  const category =
    selectedItem?.category ||
    (prefersLocationOnlyTracking(operation.item.name, operation.tags)
      ? 'general'
      : operation.category === 'general'
        ? inferItemCategory(operation.item.name, operation.tags)
        : operation.category);
  const expiryDate =
    operation.expiry && operation.expiry.value ? operation.expiry.value : '';
  const resolved: ResolvedAiOperation = {
    clientOperationId: operation.clientOperationId,
    type: operation.type,
    itemName: operation.item.name,
    qualifiers: operation.item.qualifiers,
    quantity: operation.quantity ? operation.quantity.value : null,
    quantityUnit: operation.quantity && operation.quantity.unit
      ? operation.quantity.unit
      : '',
    quantityProvided: Boolean(operation.quantity && operation.quantity.value !== null),
    category,
    important:
      selectedItem
        ? selectedItem.important
        : operation.important ||
          inferItemImportance(operation.item.name, operation.tags),
    trackingMode: expiryDate
      ? 'expiry'
      : selectedItem?.trackingMode ||
        inferTrackingMode(
          category,
          '',
          operation.item.name,
          operation.tags
        ),
    stockLevel:
      operation.stockLevel !== null
        ? normalizeStockLevel(operation.stockLevel)
        : selectedItem?.stockLevel || 'unknown',
    stockLevelProvided: operation.stockLevel !== null,
    locationSegments: normalizedLocation.segments,
    expiryDate,
    expiryPrecision: operation.expiry ? operation.expiry.precision : 'none',
    expirySourceText:
      operation.expiry && operation.expiry.originalText
        ? operation.expiry.originalText
        : '',
    remindDays: selectedItem?.remindDays ?? 7,
    tags: operation.tags,
    remark: normalizedLocation.remark,
    remarkProvided:
      operation.remark !== null || normalizedLocation.movedDetails.length > 0,
    locationResolution,
    itemResolution,
    acceptCreateLocation: false,
    duplicateCandidateId: null,
    duplicateChoice: '',
    sameNameCandidateIds: [],
    sameNameSelectedItemId: null,
    sameNameChoice: '',
    warnings: normalizedLocation.movedDetails.length
      ? ['已将物品在容器内的方位细节移到备注']
      : [],
    issues: []
  };
  return recalculateOperationIssues(resolved, database);
}

export function resolveAiResponse(
  response: AiModelResponse,
  rawUserText: string,
  providerPresetId: string,
  model: string,
  database = getDatabase()
): AiDraft {
  const now = Date.now();
  return {
    id: `draft_${now.toString(36)}_${Math.random().toString(36).slice(2, 9)}`,
    schemaVersion: 1,
    baseDatabaseRevision: database.revision,
    rawUserText,
    modelConfigSnapshot: { providerPresetId, model },
    modelWarnings: response.warnings,
    operations: response.operations.map((operation) =>
      resolveOperation(operation, database)
    ),
    createdAt: now,
    expiresAt: now + 30 * 60 * 1000
  };
}

function operationToProposal(operation: ResolvedAiOperation): AiProposedOperation {
  return {
    clientOperationId: operation.clientOperationId,
    type: operation.type,
    item: {
      name: operation.itemName,
      qualifiers: operation.qualifiers
    },
    category: operation.category,
    important: operation.important,
    stockLevel: operation.stockLevelProvided ? operation.stockLevel : null,
    quantity: {
      value: operation.quantity,
      unit: operation.quantityUnit || null
    },
    location: operation.locationSegments.length
      ? {
          segments: operation.locationSegments
        }
      : null,
    expiry: {
      value: operation.expiryDate || null,
      precision: operation.expiryDate ? operation.expiryPrecision : 'none',
      originalText: operation.expirySourceText || null
    },
    tags: operation.tags,
    remark: operation.remarkProvided ? operation.remark : null
  };
}

export function refreshDraftAgainstDatabase(
  draft: AiDraft,
  database = getDatabase()
): AiDraft {
  const refreshed = draft.operations.map((operation) => {
    const next = resolveOperation(operationToProposal(operation), database);
    next.category = operation.category || next.category;
    next.important =
      operation.important === undefined ? next.important : operation.important;
    next.trackingMode = operation.trackingMode || next.trackingMode;
    next.stockLevel = operation.stockLevel || next.stockLevel;
    next.stockLevelProvided = operation.stockLevelProvided;
    next.remindDays =
      operation.remindDays === undefined ? next.remindDays : operation.remindDays;
    next.warnings = Array.from(
      new Set([...(operation.warnings || []), ...next.warnings])
    );
    if (
      operation.itemResolution.selectedItemId &&
      next.itemResolution.candidateItemIds.includes(
        operation.itemResolution.selectedItemId
      )
    ) {
      next.itemResolution.selectedItemId = operation.itemResolution.selectedItemId;
      next.itemResolution.status = 'matched';
    }
    if (
      operation.locationResolution &&
      operation.locationResolution.matchedLocationId &&
      next.locationResolution &&
      next.locationResolution.candidateLocationIds.includes(
        operation.locationResolution.matchedLocationId
      )
    ) {
      next.locationResolution.matchedLocationId =
        operation.locationResolution.matchedLocationId;
      next.locationResolution.status = 'matched';
    }
    next.acceptCreateLocation =
      operation.acceptCreateLocation &&
      next.locationResolution?.status === 'proposed_new';
    next.duplicateChoice =
      next.duplicateCandidateId === operation.duplicateCandidateId
        ? operation.duplicateChoice
        : '';
    next.sameNameSelectedItemId =
      operation.sameNameSelectedItemId &&
      next.sameNameCandidateIds.includes(operation.sameNameSelectedItemId)
        ? operation.sameNameSelectedItemId
        : next.sameNameSelectedItemId;
    next.sameNameChoice = next.sameNameCandidateIds.length
      ? operation.sameNameChoice
      : '';
    return recalculateOperationIssues(next, database);
  });
  return {
    ...draft,
    baseDatabaseRevision: database.revision,
    operations: refreshed
  };
}

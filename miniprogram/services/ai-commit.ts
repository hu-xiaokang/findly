import type {
  AiCommitPlan,
  AiCommitResult,
  AiDraft,
  CreateLocationCommand,
  ResolvedAiOperation,
  UpdateItemCommand
} from '../types/ai';
import { AiServiceError } from '../types/ai';
import type { Database, ItemRecord, LocationRecord } from '../types/index';
import {
  commitDatabaseSnapshot,
  getDatabase,
  SCHEMA_VERSION
} from './database';
import { clearAiDraft } from './ai-draft';
import { createId } from '../utils/id';
import {
  appendCreatedActivityToDatabase,
  applySemanticOperationToDatabase
} from './memory';
import { inferTrackingMode } from '../utils/item';
import { rememberItemLocation } from './item-location-appearances';

const committedDrafts = new Set<string>();

function finalLocationRef(
  operation: ResolvedAiOperation,
  commands: CreateLocationCommand[],
  pathCache: Map<string, { locationId: string | null; tempId: string | null }>
): { locationId: string | null; tempId: string | null } {
  const resolution = operation.locationResolution;
  if (!resolution) {
    throw new AiServiceError('COMMIT_VALIDATION_FAILED', '物品缺少确定位置');
  }
  if (resolution.status === 'matched' && resolution.matchedLocationId) {
    return { locationId: resolution.matchedLocationId, tempId: null };
  }
  if (resolution.status !== 'proposed_new' || !operation.acceptCreateLocation) {
    throw new AiServiceError('COMMIT_VALIDATION_FAILED', '新位置尚未确认');
  }

  let parentLocationId = resolution.existingParentId;
  let parentTempId: string | null = null;
  const pathParts: string[] = [parentLocationId || 'root'];
  for (const segment of resolution.proposedSegments) {
    pathParts.push(segment.trim().toLocaleLowerCase());
    const key = pathParts.join('/');
    const cached = pathCache.get(key);
    if (cached) {
      parentLocationId = cached.locationId;
      parentTempId = cached.tempId;
      continue;
    }
    const tempId = `ai_location_${commands.length + 1}`;
    commands.push({
      tempId,
      name: segment.trim(),
      parentLocationId,
      parentTempId
    });
    parentLocationId = null;
    parentTempId = tempId;
    pathCache.set(key, { locationId: null, tempId });
  }
  return { locationId: parentLocationId, tempId: parentTempId };
}

function mergeUpdate(
  updates: UpdateItemCommand[],
  itemId: string,
  patch: UpdateItemCommand['patch'],
  locationTempId?: string | null
): void {
  const existing = updates.find((item) => item.itemId === itemId);
  if (existing) {
    existing.patch = { ...existing.patch, ...patch };
    if (locationTempId) existing.locationTempId = locationTempId;
  } else {
    updates.push({ itemId, patch, locationTempId: locationTempId || null });
  }
}

export function buildAiCommitPlan(
  draft: AiDraft,
  database = getDatabase()
): AiCommitPlan {
  if (draft.operations.some((operation) => operation.issues.length)) {
    throw new AiServiceError(
      'COMMIT_VALIDATION_FAILED',
      '确认单仍有未解决的问题'
    );
  }
  const plan: AiCommitPlan = {
    draftId: draft.id,
    baseDatabaseRevision: draft.baseDatabaseRevision,
    createLocations: [],
    createItems: [],
    updateItems: [],
    semanticItems: []
  };
  const pathCache = new Map<
    string,
    { locationId: string | null; tempId: string | null }
  >();

  draft.operations.forEach((operation, index) => {
    if (
      operation.type === 'confirm_item' ||
      operation.type === 'set_stock_level' ||
      operation.type === 'finish_item' ||
      operation.type === 'discard_item' ||
      operation.type === 'reopen_item'
    ) {
      const itemId = operation.itemResolution.selectedItemId;
      if (!itemId) {
        throw new AiServiceError(
          'COMMIT_VALIDATION_FAILED',
          '没有确定要操作的物品'
        );
      }
      plan.semanticItems.push({
        itemId,
        type: operation.type,
        stockLevel:
          operation.type === 'set_stock_level' ? operation.stockLevel : null,
        clientOperationId: operation.clientOperationId
      });
      return;
    }
    if (operation.type === 'add_item') {
      const location = finalLocationRef(
        operation,
        plan.createLocations,
        pathCache
      );
      const quantity = operation.quantity;
      if (operation.duplicateChoice === 'merge_quantity') {
        const duplicate = database.items.find(
          (item) => item.id === operation.duplicateCandidateId
        );
        if (!duplicate) {
          throw new AiServiceError(
            'COMMIT_VALIDATION_FAILED',
            '待合并物品已不存在'
          );
        }
        const mergedQuantity =
          duplicate.quantity === null && quantity === null
            ? null
            : (duplicate.quantity || 0) + (quantity || 0);
        if (mergedQuantity !== null && mergedQuantity > 99999) {
          throw new AiServiceError(
            'COMMIT_VALIDATION_FAILED',
            '合并后的数量超过 99999'
          );
        }
        mergeUpdate(plan.updateItems, duplicate.id, {
          quantity: mergedQuantity,
          quantityUnit: operation.quantityUnit || duplicate.quantityUnit
        });
        return;
      }
      if (operation.sameNameChoice === 'move_existing') {
        const existing = database.items.find(
          (item) => item.id === operation.sameNameSelectedItemId
        );
        if (
          !existing ||
          !operation.sameNameCandidateIds.includes(existing.id)
        ) {
          throw new AiServiceError(
            'COMMIT_VALIDATION_FAILED',
            '待移动的同名物品已不存在'
          );
        }
        const patch: UpdateItemCommand['patch'] = {};
        if (location.locationId) patch.locationId = location.locationId;
        mergeUpdate(
          plan.updateItems,
          existing.id,
          patch,
          location.tempId
        );
        return;
      }
      plan.createItems.push({
        tempId: `ai_item_${index + 1}`,
        name: operation.itemName.trim(),
        locationId: location.locationId,
        locationTempId: location.tempId,
        quantity,
        quantityUnit: operation.quantityUnit,
        category: operation.category,
        trackingMode: operation.trackingMode,
        stockLevel: operation.stockLevel,
        important: operation.important,
        tags: operation.tags,
        remark: operation.remark,
        expiryDate: operation.expiryDate,
        expiryPrecision: operation.expiryDate
          ? operation.expiryPrecision
          : 'none',
        expirySourceText: operation.expirySourceText,
        remindDays: operation.remindDays
      });
      return;
    }

    const itemId = operation.itemResolution.selectedItemId;
    if (!itemId) {
      throw new AiServiceError(
        'COMMIT_VALIDATION_FAILED',
        '没有确定要更新的物品'
      );
    }
    const patch: UpdateItemCommand['patch'] = {};
    if (operation.type === 'move_item') {
      const location = finalLocationRef(
        operation,
        plan.createLocations,
        pathCache
      );
      if (location.locationId) patch.locationId = location.locationId;
      mergeUpdate(plan.updateItems, itemId, patch, location.tempId);
      return;
    } else {
      if (operation.quantityProvided && operation.quantity !== null) {
        patch.quantity = operation.quantity;
        patch.quantityUnit = operation.quantityUnit;
      }
      patch.category = operation.category;
      patch.important = operation.important;
      if (operation.tags.length) patch.tags = operation.tags;
      if (operation.stockLevelProvided) patch.stockLevel = operation.stockLevel;
      if (operation.remarkProvided) patch.remark = operation.remark;
      if (operation.expiryDate) {
        patch.expiryDate = operation.expiryDate;
        patch.expiryPrecision = operation.expiryPrecision;
        patch.expirySourceText = operation.expirySourceText;
        patch.remindDays = operation.remindDays;
        patch.trackingMode = 'expiry';
      }
      if (operation.locationResolution) {
        const location = finalLocationRef(
          operation,
          plan.createLocations,
          pathCache
        );
        if (location.locationId) patch.locationId = location.locationId;
        if (location.tempId) {
          mergeUpdate(plan.updateItems, itemId, patch, location.tempId);
          return;
        }
      }
    }
    mergeUpdate(plan.updateItems, itemId, patch);
  });
  return plan;
}

function applyPlan(database: Database, plan: AiCommitPlan): Database {
  const next: Database = JSON.parse(JSON.stringify(database));
  const now = Date.now();
  const locationIds = new Map<string, string>();

  plan.createLocations.forEach((command) => {
    const parentId = command.parentTempId
      ? locationIds.get(command.parentTempId) || null
      : command.parentLocationId;
    if (command.parentTempId && !parentId) {
      throw new AiServiceError(
        'COMMIT_VALIDATION_FAILED',
        '新位置的上级映射失败'
      );
    }
    const id = createId('loc');
    const location: LocationRecord = {
      id,
      name: command.name,
      parentId,
      type: '',
      imagePath: '',
      remark: '由一句话录入创建',
      sortOrder: next.locations.length,
      createdAt: now,
      updatedAt: now
    };
    next.locations.push(location);
    locationIds.set(command.tempId, id);
  });

  plan.createItems.forEach((command) => {
    const locationId = command.locationTempId
      ? locationIds.get(command.locationTempId)
      : command.locationId;
    if (!locationId) {
      throw new AiServiceError(
        'COMMIT_VALIDATION_FAILED',
        '新增物品的位置映射失败'
      );
    }
    const trackingMode = command.expiryDate
      ? 'expiry'
      : command.trackingMode ||
        inferTrackingMode(
          command.category,
          '',
          command.name,
          command.tags
        );
    const item: ItemRecord = {
      id: createId('item'),
      name: command.name,
      locationId,
      imagePath: '',
      category: command.category,
      trackingMode,
      important: command.important,
      status: 'active',
      stockLevel:
        trackingMode === 'memory'
          ? 'unknown'
          : command.stockLevel === 'unknown'
            ? 'available'
            : command.stockLevel,
      reminderSnoozedUntil: 0,
      quantity: command.quantity,
      quantityUnit: command.quantityUnit,
      tags: command.tags,
      remark: command.remark,
      expiryDate: command.expiryDate,
      expiryPrecision: command.expiryPrecision,
      expirySourceText: command.expirySourceText,
      remindDays: command.remindDays,
      lastConfirmedAt: now,
      confirmationSource: 'ai',
      freshnessWindowDays: null,
      closedAt: 0,
      createdAt: now,
      updatedAt: now
    };
    next.items.push(item);
    rememberItemLocation(next, item.id, item.locationId, now);
    appendCreatedActivityToDatabase(
      next,
      item,
      'ai',
      `${plan.draftId}_${command.tempId}`,
      now
    );
  });

  plan.updateItems.forEach((command) => {
    const index = next.items.findIndex((item) => item.id === command.itemId);
    if (index < 0) {
      throw new AiServiceError(
        'COMMIT_VALIDATION_FAILED',
        '待更新物品不存在'
      );
    }
    const resolvedPatch = { ...command.patch };
    if (command.locationTempId) {
      const resolvedLocationId = locationIds.get(command.locationTempId);
      if (!resolvedLocationId) {
        throw new AiServiceError(
          'COMMIT_VALIDATION_FAILED',
          '更新物品的位置映射失败'
        );
      }
      resolvedPatch.locationId = resolvedLocationId;
    }
    const current = next.items[index];
    const operationId = `${plan.draftId}_update_${command.itemId}`;
    if (
      resolvedPatch.locationId &&
      resolvedPatch.locationId !== current.locationId
    ) {
      applySemanticOperationToDatabase(
        next,
        'move_item',
        command.itemId,
        {
          source: 'ai',
          clientOperationId: operationId,
          locationId: resolvedPatch.locationId
        },
        now
      );
    } else if (
      Object.prototype.hasOwnProperty.call(resolvedPatch, 'quantity') &&
      resolvedPatch.quantity !== current.quantity
    ) {
      applySemanticOperationToDatabase(
        next,
        'correct_quantity',
        command.itemId,
        {
          source: 'ai',
          clientOperationId: operationId,
          quantity: resolvedPatch.quantity as number | null,
          quantityUnit: resolvedPatch.quantityUnit
        },
        now
      );
    } else if (
      resolvedPatch.stockLevel &&
      resolvedPatch.stockLevel !== current.stockLevel
    ) {
      applySemanticOperationToDatabase(
        next,
        'set_stock_level',
        command.itemId,
        {
          source: 'ai',
          clientOperationId: operationId,
          stockLevel: resolvedPatch.stockLevel
        },
        now
      );
    } else if (
      resolvedPatch.expiryDate !== undefined &&
      resolvedPatch.expiryDate !== current.expiryDate
    ) {
      applySemanticOperationToDatabase(
        next,
        'confirm_item',
        command.itemId,
        {
          source: 'ai',
          clientOperationId: operationId
        },
        now
      );
    }
    next.items[index] = {
      ...next.items[index],
      ...resolvedPatch,
      lastConfirmedAt:
        resolvedPatch.expiryDate !== undefined
          ? now
          : next.items[index].lastConfirmedAt,
      confirmationSource:
        resolvedPatch.expiryDate !== undefined
          ? 'ai'
          : next.items[index].confirmationSource,
      reminderSnoozedUntil:
        resolvedPatch.expiryDate !== undefined
          ? 0
          : next.items[index].reminderSnoozedUntil,
      updatedAt: now
    } as ItemRecord;
  });
  plan.semanticItems.forEach((command) => {
    applySemanticOperationToDatabase(
      next,
      command.type,
      command.itemId,
      {
        source: 'ai',
        clientOperationId: `${plan.draftId}_${command.clientOperationId}`,
        stockLevel: command.stockLevel
      },
      now
    );
  });
  next.schemaVersion = SCHEMA_VERSION;
  return next;
}

export function commitAiDraft(plan: AiCommitPlan): AiCommitResult {
  if (committedDrafts.has(plan.draftId)) {
    throw new AiServiceError(
      'COMMIT_VALIDATION_FAILED',
      '这份草稿已经提交过了'
    );
  }
  const database = getDatabase();
  if (database.revision !== plan.baseDatabaseRevision) {
    throw new AiServiceError(
      'DATABASE_CHANGED',
      '确认期间数据发生变化，请重新检查确认单'
    );
  }
  const next = applyPlan(database, plan);
  try {
    const committed = commitDatabaseSnapshot(next, database.revision);
    committedDrafts.add(plan.draftId);
    clearAiDraft();
    return {
      createdLocationCount: plan.createLocations.length,
      createdItemCount: plan.createItems.length,
      updatedItemCount: plan.updateItems.length + plan.semanticItems.length,
      database: committed
    };
  } catch (error: any) {
    if (error instanceof AiServiceError) throw error;
    if (error && error.message === 'DATABASE_REVISION_CHANGED') {
      throw new AiServiceError('DATABASE_CHANGED', '数据已变化，请重新确认');
    }
    throw new AiServiceError(
      'COMMIT_VALIDATION_FAILED',
      '写入失败，原有数据没有被修改'
    );
  }
}

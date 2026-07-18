import type {
  ConfirmationSource,
  Database,
  ItemActivityType,
  ItemRecord,
  StockLevel
} from '../types/index';
import { createId } from '../utils/id';
import {
  isValidExpiryDate,
  normalizeExpiryPrecision,
  normalizeRemindDays
} from '../utils/expiry';
import {
  normalizeItemCategory,
  normalizeStockLevel,
  normalizeTrackingMode
} from '../utils/item';
import { getMemoryMeta } from '../utils/memory';
import {
  MAX_ACTIVITIES,
  commitDatabaseSnapshot,
  getDatabase
} from './database';
import { rememberItemLocation } from './item-location-appearances';

const ACTOR_ID = 'local';
const REVIEW_SKIP_KEY = 'findly_review_skips_v1';
const REVIEW_SKIP_MS = 7 * 24 * 60 * 60 * 1000;

interface OperationOptions {
  source?: ConfirmationSource;
  clientOperationId?: string;
}

export type SemanticAiAction =
  | 'move_item'
  | 'correct_quantity'
  | 'confirm_item'
  | 'set_stock_level'
  | 'finish_item'
  | 'discard_item'
  | 'reopen_item';

interface ReviewSkipMap {
  [itemId: string]: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function sourceOf(options?: OperationOptions): ConfirmationSource {
  return options && options.source ? options.source : 'manual';
}

function operationIdOf(options?: OperationOptions): string {
  return options && options.clientOperationId
    ? options.clientOperationId
    : createId('operation');
}

function getItemIndex(database: Database, itemId: string): number {
  const index = database.items.findIndex((item) => item.id === itemId);
  if (index < 0) throw new Error('物品不存在');
  return index;
}

function ensureActive(item: ItemRecord): void {
  if (item.status !== 'active') throw new Error('该物品已结束记录，请先恢复');
}

function appendActivity(
  database: Database,
  item: ItemRecord,
  type: ItemActivityType,
  summary: string,
  source: ConfirmationSource,
  clientOperationId: string,
  now: number
): void {
  if (
    database.activities.some(
      (activity) => activity.clientOperationId === clientOperationId
    )
  ) {
    return;
  }
  database.activities.push({
    id: createId('activity'),
    itemId: item.id,
    type,
    source,
    createdAt: now,
    clientOperationId,
    actorId: ACTOR_ID,
    summary
  });
  if (database.activities.length > MAX_ACTIVITIES) {
    database.activities = database.activities
      .sort((left, right) => left.createdAt - right.createdAt)
      .slice(-MAX_ACTIVITIES);
  }
}

function confirmedItem(
  current: ItemRecord,
  now: number,
  source: ConfirmationSource
): ItemRecord {
  return {
    ...current,
    lastConfirmedAt: now,
    confirmationSource: source,
    reminderSnoozedUntil: 0,
    updatedAt: now
  };
}

export function appendCreatedActivityToDatabase(
  database: Database,
  item: ItemRecord,
  source: ConfirmationSource,
  clientOperationId: string,
  now = Date.now()
): void {
  appendActivity(
    database,
    item,
    'created',
    `记录了“${item.name}”`,
    source,
    clientOperationId,
    now
  );
}

export function applySemanticOperationToDatabase(
  database: Database,
  action: SemanticAiAction,
  itemId: string,
  options: {
    source: ConfirmationSource;
    clientOperationId: string;
    stockLevel?: StockLevel | null;
    locationId?: string;
    quantity?: number | null;
    quantityUnit?: string;
  },
  now = Date.now()
): ItemRecord {
  const index = getItemIndex(database, itemId);
  const current = database.items[index];
  if (
    database.activities.some(
      (activity) => activity.clientOperationId === options.clientOperationId
    )
  ) {
    return current;
  }

  if (action === 'reopen_item') {
    if (current.status === 'active') throw new Error('该物品仍在记录中');
    const next: ItemRecord = {
      ...current,
      status: 'active',
      closedAt: 0,
      lastConfirmedAt: now,
      confirmationSource: options.source,
      reminderSnoozedUntil: 0,
      updatedAt: now
    };
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'reopened',
      `恢复记录“${next.name}”`,
      options.source,
      options.clientOperationId,
      now
    );
    return next;
  }

  ensureActive(current);
  if (action === 'move_item') {
    if (
      !options.locationId ||
      !database.locations.some((location) => location.id === options.locationId)
    ) {
      throw new Error('目标位置不存在');
    }
    const next = {
      ...confirmedItem(current, now, options.source),
      locationId: options.locationId
    };
    database.items[index] = next;
    rememberItemLocation(database, next.id, next.locationId, now);
    appendActivity(
      database,
      next,
      'moved',
      `更新了“${next.name}”的位置`,
      options.source,
      options.clientOperationId,
      now
    );
    return next;
  }
  if (action === 'correct_quantity') {
    const next = {
      ...confirmedItem(current, now, options.source),
      quantity:
        options.quantity === null
          ? null
          : Math.max(1, Math.floor(Number(options.quantity))),
      quantityUnit:
        options.quantityUnit === undefined
          ? current.quantityUnit
          : String(options.quantityUnit).trim().slice(0, 12)
    };
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'quantity_corrected',
      `更新了“${next.name}”的数量`,
      options.source,
      options.clientOperationId,
      now
    );
    return next;
  }
  if (action === 'confirm_item') {
    const next = confirmedItem(current, now, options.source);
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'confirmed',
      `确认“${next.name}”仍在原处`,
      options.source,
      options.clientOperationId,
      now
    );
    return next;
  }
  if (action === 'set_stock_level') {
    if (!options.stockLevel) throw new Error('缺少余量状态');
    const next = {
      ...confirmedItem(current, now, options.source),
      stockLevel: options.stockLevel
    };
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'stock_level_changed',
      `更新了“${next.name}”的余量`,
      options.source,
      options.clientOperationId,
      now
    );
    return next;
  }

  const discarded = action === 'discard_item';
  const status = discarded ? 'discarded' : 'finished';
  const next: ItemRecord = {
    ...current,
    status,
    closedAt: now,
    lastConfirmedAt: now,
    confirmationSource: options.source,
    reminderSnoozedUntil: 0,
    updatedAt: now
  };
  database.items[index] = next;
  appendActivity(
    database,
    next,
    discarded ? 'discarded' : 'finished',
    discarded
      ? `将“${next.name}”记为已丢弃`
      : `将“${next.name}”记为已用完`,
    options.source,
    options.clientOperationId,
    now
  );
  return next;
}

function runMutation(
  mutate: (database: Database) => ItemRecord
): ItemRecord {
  const database = getDatabase();
  const expectedRevision = database.revision;
  const result = mutate(database);
  commitDatabaseSnapshot(database, expectedRevision);
  return clone(result);
}

export function confirmItem(
  itemId: string,
  options?: OperationOptions
): ItemRecord {
  return runMutation((database) => {
    const index = getItemIndex(database, itemId);
    const current = database.items[index];
    ensureActive(current);
    const source = sourceOf(options);
    const operationId = operationIdOf(options);
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return current;
    }
    const now = Date.now();
    const next = confirmedItem(current, now, source);
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'confirmed',
      `确认“${next.name}”仍在原处`,
      source,
      operationId,
      now
    );
    return next;
  });
}

export function confirmItems(
  itemIds: string[],
  options?: OperationOptions
): number {
  const uniqueIds = Array.from(new Set(itemIds));
  if (!uniqueIds.length) return 0;
  const database = getDatabase();
  const expectedRevision = database.revision;
  const source = sourceOf(options);
  const now = Date.now();
  let count = 0;
  uniqueIds.forEach((itemId, index) => {
    const itemIndex = database.items.findIndex((item) => item.id === itemId);
    if (itemIndex < 0 || database.items[itemIndex].status !== 'active') return;
    const operationId = options && options.clientOperationId
      ? `${options.clientOperationId}_${index}`
      : createId('operation');
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return;
    }
    const next = confirmedItem(database.items[itemIndex], now, source);
    database.items[itemIndex] = next;
    appendActivity(
      database,
      next,
      'confirmed',
      `确认“${next.name}”仍在原处`,
      source,
      operationId,
      now
    );
    count += 1;
  });
  if (count) commitDatabaseSnapshot(database, expectedRevision);
  return count;
}

export function moveAndConfirmItem(
  itemId: string,
  locationId: string,
  options?: OperationOptions
): ItemRecord {
  return runMutation((database) => {
    if (!database.locations.some((location) => location.id === locationId)) {
      throw new Error('目标位置不存在');
    }
    const index = getItemIndex(database, itemId);
    const current = database.items[index];
    ensureActive(current);
    const source = sourceOf(options);
    const operationId = operationIdOf(options);
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return current;
    }
    const now = Date.now();
    const next = {
      ...confirmedItem(current, now, source),
      locationId
    };
    database.items[index] = next;
    rememberItemLocation(database, next.id, next.locationId, now);
    appendActivity(
      database,
      next,
      'moved',
      `更新了“${next.name}”的位置`,
      source,
      operationId,
      now
    );
    return next;
  });
}

export function moveAndConfirmItems(
  itemIds: string[],
  locationId: string,
  options?: OperationOptions
): number {
  const uniqueIds = Array.from(new Set(itemIds));
  if (!uniqueIds.length) return 0;
  const database = getDatabase();
  if (!database.locations.some((location) => location.id === locationId)) {
    throw new Error('目标位置不存在');
  }
  const expectedRevision = database.revision;
  const source = sourceOf(options);
  const now = Date.now();
  let count = 0;
  uniqueIds.forEach((itemId, index) => {
    const itemIndex = database.items.findIndex((item) => item.id === itemId);
    if (itemIndex < 0 || database.items[itemIndex].status !== 'active') return;
    const operationId = options && options.clientOperationId
      ? `${options.clientOperationId}_${index}`
      : createId('operation');
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return;
    }
    const next = {
      ...confirmedItem(database.items[itemIndex], now, source),
      locationId
    };
    database.items[itemIndex] = next;
    rememberItemLocation(database, next.id, next.locationId, now);
    appendActivity(
      database,
      next,
      'moved',
      `更新了“${next.name}”的位置`,
      source,
      operationId,
      now
    );
    count += 1;
  });
  if (count) commitDatabaseSnapshot(database, expectedRevision);
  return count;
}

export function setStockLevel(
  itemId: string,
  stockLevel: StockLevel,
  options?: OperationOptions
): ItemRecord {
  if (
    stockLevel !== 'unknown' &&
    stockLevel !== 'available' &&
    stockLevel !== 'low'
  ) {
    throw new Error('余量状态无效');
  }
  return runMutation((database) => {
    const index = getItemIndex(database, itemId);
    const current = database.items[index];
    ensureActive(current);
    const source = sourceOf(options);
    const operationId = operationIdOf(options);
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return current;
    }
    const now = Date.now();
    const next = {
      ...confirmedItem(current, now, source),
      stockLevel
    };
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'stock_level_changed',
      `将“${next.name}”的余量记为${
        stockLevel === 'low' ? '不多了' : stockLevel === 'available' ? '还有' : '不确定'
      }`,
      source,
      operationId,
      now
    );
    return next;
  });
}

export function correctQuantity(
  itemId: string,
  quantity: number | null,
  quantityUnit?: string,
  options?: OperationOptions
): ItemRecord {
  const normalized =
    quantity === null ? null : Math.max(1, Math.floor(Number(quantity)));
  if (
    quantity !== null &&
    (normalized === null || !Number.isFinite(normalized))
  ) {
    throw new Error('数量格式不正确');
  }
  return runMutation((database) => {
    const index = getItemIndex(database, itemId);
    const current = database.items[index];
    ensureActive(current);
    const source = sourceOf(options);
    const operationId = operationIdOf(options);
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return current;
    }
    const now = Date.now();
    const next = {
      ...confirmedItem(current, now, source),
      quantity: normalized,
      quantityUnit:
        quantityUnit === undefined
          ? current.quantityUnit
          : String(quantityUnit).trim().slice(0, 12)
    };
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'quantity_corrected',
      normalized === null
        ? `取消了“${next.name}”的精确数量`
        : `将“${next.name}”的数量改为 ${normalized}${next.quantityUnit}`,
      source,
      operationId,
      now
    );
    return next;
  });
}

function closeItem(
  itemId: string,
  status: 'finished' | 'discarded' | 'archived',
  options?: OperationOptions
): ItemRecord {
  return runMutation((database) => {
    const index = getItemIndex(database, itemId);
    const current = database.items[index];
    ensureActive(current);
    const source = sourceOf(options);
    const operationId = operationIdOf(options);
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return current;
    }
    const now = Date.now();
    const next: ItemRecord = {
      ...current,
      status,
      closedAt: now,
      lastConfirmedAt: now,
      confirmationSource: source,
      reminderSnoozedUntil: 0,
      updatedAt: now
    };
    database.items[index] = next;
    const discarded = status === 'discarded';
    appendActivity(
      database,
      next,
      discarded ? 'discarded' : 'finished',
      status === 'archived'
        ? `结束记录“${next.name}”`
        : discarded
          ? `将“${next.name}”记为已丢弃`
          : `将“${next.name}”记为已用完`,
      source,
      operationId,
      now
    );
    return next;
  });
}

export function finishItem(
  itemId: string,
  options?: OperationOptions
): ItemRecord {
  return closeItem(itemId, 'finished', options);
}

export function discardItem(
  itemId: string,
  options?: OperationOptions
): ItemRecord {
  return closeItem(itemId, 'discarded', options);
}

export function archiveItem(
  itemId: string,
  options?: OperationOptions
): ItemRecord {
  return closeItem(itemId, 'archived', options);
}

export function reopenItem(
  itemId: string,
  options?: OperationOptions
): ItemRecord {
  return runMutation((database) => {
    const index = getItemIndex(database, itemId);
    const current = database.items[index];
    if (current.status === 'active') return current;
    const source = sourceOf(options);
    const operationId = operationIdOf(options);
    if (
      database.activities.some(
        (activity) => activity.clientOperationId === operationId
      )
    ) {
      return current;
    }
    const now = Date.now();
    const next: ItemRecord = {
      ...current,
      status: 'active',
      closedAt: 0,
      lastConfirmedAt: now,
      confirmationSource: source,
      reminderSnoozedUntil: 0,
      updatedAt: now
    };
    database.items[index] = next;
    appendActivity(
      database,
      next,
      'reopened',
      `恢复记录“${next.name}”`,
      source,
      operationId,
      now
    );
    return next;
  });
}

export interface ItemFactsPatch {
  locationId?: string;
  stockLevel?: StockLevel;
  quantity?: number | null;
  quantityUnit?: string;
  reminderSnoozedUntil?: number;
}

export type ItemDetailsPatch = Partial<
  Pick<
    ItemRecord,
    | 'name'
    | 'locationId'
    | 'category'
    | 'trackingMode'
    | 'stockLevel'
    | 'quantity'
    | 'quantityUnit'
    | 'imagePath'
    | 'important'
    | 'tags'
    | 'remark'
    | 'expiryDate'
    | 'expiryPrecision'
    | 'expirySourceText'
    | 'remindDays'
    | 'freshnessWindowDays'
  >
>;

export function updateItemDetails(
  itemId: string,
  patch: ItemDetailsPatch,
  options?: OperationOptions
): ItemRecord {
  return runMutation((database) => {
    const index = getItemIndex(database, itemId);
    const current = database.items[index];
    if (
      patch.locationId &&
      !database.locations.some((location) => location.id === patch.locationId)
    ) {
      throw new Error('存放位置不存在');
    }
    const name = patch.name === undefined ? current.name : patch.name.trim();
    if (!name) throw new Error('请输入物品名称');
    const expiryDate =
      patch.expiryDate === undefined ? current.expiryDate : patch.expiryDate;
    if (expiryDate && !isValidExpiryDate(expiryDate)) {
      throw new Error('到期日期格式不正确');
    }
    const tags =
      patch.tags === undefined
        ? current.tags
        : Array.from(
            new Set(patch.tags.map((tag) => tag.trim()).filter(Boolean))
          ).slice(0, 8);
    const quantity =
      patch.quantity === undefined
        ? current.quantity
        : patch.quantity === null
          ? null
          : Math.max(1, Math.floor(Number(patch.quantity)));
    const nextLocationId = patch.locationId || current.locationId;
    const nextStockLevel =
      patch.stockLevel === undefined
        ? current.stockLevel
        : normalizeStockLevel(patch.stockLevel);
    const nextQuantityUnit =
      patch.quantityUnit === undefined
        ? current.quantityUnit
        : String(patch.quantityUnit).trim().slice(0, 12);
    const factsChanged =
      nextLocationId !== current.locationId ||
      nextStockLevel !== current.stockLevel ||
      quantity !== current.quantity ||
      nextQuantityUnit !== current.quantityUnit ||
      expiryDate !== current.expiryDate;
    const now = Date.now();
    const source = sourceOf(options);
    const next: ItemRecord = {
      ...current,
      ...patch,
      name,
      locationId: nextLocationId,
      category:
        patch.category === undefined
          ? current.category
          : normalizeItemCategory(patch.category),
      trackingMode: expiryDate
        ? 'expiry'
        : patch.trackingMode === undefined
          ? current.trackingMode
          : normalizeTrackingMode(patch.trackingMode),
      stockLevel: nextStockLevel,
      quantity,
      quantityUnit: nextQuantityUnit,
      imagePath:
        patch.imagePath === undefined ? current.imagePath : String(patch.imagePath),
      important:
        patch.important === undefined ? current.important : Boolean(patch.important),
      tags,
      remark: patch.remark === undefined ? current.remark : patch.remark.trim(),
      expiryDate,
      expiryPrecision:
        patch.expiryDate === undefined && patch.expiryPrecision === undefined
          ? current.expiryPrecision
          : normalizeExpiryPrecision(
              patch.expiryPrecision,
              patch.expiryDate === undefined ? current.expiryDate : patch.expiryDate
            ),
      expirySourceText:
        patch.expirySourceText === undefined
          ? current.expirySourceText
          : String(patch.expirySourceText).slice(0, 100),
      remindDays:
        patch.remindDays === undefined
          ? current.remindDays
          : normalizeRemindDays(patch.remindDays),
      freshnessWindowDays:
        patch.freshnessWindowDays === undefined
          ? current.freshnessWindowDays
          : patch.freshnessWindowDays === null
            ? null
            : Math.max(1, Math.floor(patch.freshnessWindowDays)),
      lastConfirmedAt: factsChanged ? now : current.lastConfirmedAt,
      confirmationSource: factsChanged ? source : current.confirmationSource,
      reminderSnoozedUntil: factsChanged ? 0 : current.reminderSnoozedUntil,
      updatedAt: now
    };
    database.items[index] = next;
    if (nextLocationId !== current.locationId) {
      rememberItemLocation(database, next.id, nextLocationId, now);
    }
    if (factsChanged) {
      const operationId = operationIdOf(options);
      const type: ItemActivityType =
        nextLocationId !== current.locationId
          ? 'moved'
          : nextStockLevel !== current.stockLevel
            ? 'stock_level_changed'
            : quantity !== current.quantity ||
                nextQuantityUnit !== current.quantityUnit
              ? 'quantity_corrected'
              : 'confirmed';
      appendActivity(
        database,
        next,
        type,
        type === 'moved'
          ? `更新了“${next.name}”的位置`
          : type === 'stock_level_changed'
            ? `更新了“${next.name}”的余量`
            : type === 'quantity_corrected'
              ? `更新了“${next.name}”的数量`
              : `更新并确认了“${next.name}”`,
        source,
        operationId,
        now
      );
    }
    return next;
  });
}

export function updateItemFacts(
  itemId: string,
  patch: ItemFactsPatch,
  options?: OperationOptions
): ItemRecord {
  if (patch.locationId !== undefined) {
    return moveAndConfirmItem(itemId, patch.locationId, options);
  }
  if (patch.quantity !== undefined || patch.quantityUnit !== undefined) {
    return correctQuantity(
      itemId,
      patch.quantity === undefined
        ? getDatabase().items.find((item) => item.id === itemId)?.quantity || null
        : patch.quantity,
      patch.quantityUnit,
      options
    );
  }
  if (patch.stockLevel !== undefined) {
    return setStockLevel(itemId, patch.stockLevel, options);
  }
  if (patch.reminderSnoozedUntil !== undefined) {
    return runMutation((database) => {
      const index = getItemIndex(database, itemId);
      const next = {
        ...database.items[index],
        reminderSnoozedUntil: Math.max(
          0,
          Number(patch.reminderSnoozedUntil) || 0
        ),
        updatedAt: Date.now()
      };
      database.items[index] = next;
      return next;
    });
  }
  return confirmItem(itemId, options);
}

function getReviewSkips(): ReviewSkipMap {
  try {
    const value = wx.getStorageSync(REVIEW_SKIP_KEY);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const result: ReviewSkipMap = {};
    Object.keys(value).forEach((itemId) => {
      const until = Number(value[itemId]);
      if (Number.isFinite(until) && until > Date.now()) result[itemId] = until;
    });
    return result;
  } catch (_error) {
    return {};
  }
}

export function skipReviewItem(itemId: string): void {
  const skips = getReviewSkips();
  skips[itemId] = Date.now() + REVIEW_SKIP_MS;
  wx.setStorageSync(REVIEW_SKIP_KEY, skips);
}

export function getReviewCandidates(limit = 5): ItemRecord[] {
  const skips = getReviewSkips();
  return getDatabase()
    .items.filter(
      (item) =>
        item.status === 'active' &&
        getMemoryMeta(item).needsReview &&
        !skips[item.id]
    )
    .sort((left, right) => {
      if (left.important !== right.important) return left.important ? -1 : 1;
      const freshnessDifference =
        getMemoryMeta(right).daysSinceConfirmed -
        getMemoryMeta(left).daysSinceConfirmed;
      if (freshnessDifference) return freshnessDifference;
      return left.lastConfirmedAt - right.lastConfirmedAt;
    })
    .slice(0, Math.max(1, limit));
}

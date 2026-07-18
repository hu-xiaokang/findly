import type {
  AppSettings,
  ConfirmationSource,
  Database,
  ItemActivity,
  ItemLocationAppearance,
  ItemRecord,
  LocationRecord
} from '../types/index';
import { createId } from '../utils/id';
import {
  isValidExpiryDate,
  normalizeExpiryPrecision,
  normalizeRemindDays
} from '../utils/expiry';
import {
  inferItemCategory,
  inferItemImportance,
  inferTrackingMode,
  normalizeItemCategory,
  normalizeStockLevel,
  normalizeTrackingMode,
  prefersLocationOnlyTracking
} from '../utils/item';
import { canMoveLocation, getDescendantIds } from '../utils/location';
import {
  MAX_ITEM_LOCATION_APPEARANCES,
  refreshLocationAppearanceSnapshots,
  rememberItemLocation,
  removeItemAppearances,
  seedCurrentItemLocations
} from './item-location-appearances';

const STORAGE_KEY = 'findly_database_v2';
const STAGING_KEY = 'findly_database_staging_v2';
export const SCHEMA_VERSION = 2;
export const MAX_ACTIVITIES = 500;

let currentDatabase: Database | null = null;

function emptyDatabase(): Database {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    locations: [],
    items: [],
    activities: [],
    itemLocationAppearances: [],
    settings: {
      recentSearches: [],
      lastBackupAt: null
    }
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function normalizeItemDefaults(database: Database): boolean {
  let changed = false;
  database.items = database.items.map((item) => {
    if (item.expiryDate && item.trackingMode !== 'expiry') {
      changed = true;
      return {
        ...item,
        trackingMode: 'expiry' as const
      };
    }
    const hasNoMeaningfulQuantity =
      item.quantity === null ||
      (item.quantity === 1 && !item.quantityUnit.trim());
    if (
      item.trackingMode !== 'stock' ||
      item.stockLevel !== 'unknown' ||
      !hasNoMeaningfulQuantity ||
      !prefersLocationOnlyTracking(item.name, item.tags)
    ) {
      return item;
    }
    changed = true;
    return {
      ...item,
      trackingMode: 'memory' as const
    };
  });
  return changed;
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requireKeys(
  value: Record<string, any>,
  keys: string[],
  field: string
): void {
  const unknown = Object.keys(value).find((key) => !keys.includes(key));
  if (unknown) throw new Error(`${field}包含未知字段：${unknown}`);
  const missing = keys.find(
    (key) => !Object.prototype.hasOwnProperty.call(value, key)
  );
  if (missing) throw new Error(`${field}缺少字段：${missing}`);
}

function requireString(value: unknown, field: string, allowEmpty = true): string {
  if (typeof value !== 'string') throw new Error(`${field}格式不正确`);
  if (!allowEmpty && !value.trim()) throw new Error(`${field}不能为空`);
  return value;
}

function requireNumber(value: unknown, field: string, allowZero = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${field}格式不正确`);
  }
  const result = value;
  if (result < 0 || (!allowZero && result === 0)) {
    throw new Error(`${field}格式不正确`);
  }
  return result;
}

function requireInteger(value: unknown, field: string, allowZero = true): number {
  const result = requireNumber(value, field, allowZero);
  if (!Number.isInteger(result)) throw new Error(`${field}格式不正确`);
  return result;
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${field}格式不正确`);
  return value;
}

function requireNullablePositiveInteger(
  value: unknown,
  field: string
): number | null {
  if (value === null) return null;
  const result = requireInteger(value, field, false);
  if (result > 99999) throw new Error(`${field}超出范围`);
  return result;
}

function requireTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 8) {
    throw new Error('物品标签格式不正确');
  }
  const tags = value.map((tag) => requireString(tag, '物品标签', false).trim());
  if (tags.some((tag) => tag.length > 12)) {
    throw new Error('物品标签长度超出限制');
  }
  if (new Set(tags).size !== tags.length) throw new Error('物品标签不能重复');
  return tags;
}

function requireSource(value: unknown): ConfirmationSource {
  if (
    value !== 'manual' &&
    value !== 'ai' &&
    value !== 'search' &&
    value !== 'reminder'
  ) {
    throw new Error('确认来源格式不正确');
  }
  return value;
}

function parseLocation(value: unknown): LocationRecord {
  if (!isRecord(value)) throw new Error('位置格式不正确');
  requireKeys(
    value,
    [
      'id',
      'name',
      'parentId',
      'type',
      'imagePath',
      'remark',
      'sortOrder',
      'createdAt',
      'updatedAt'
    ],
    '位置'
  );
  const name = requireString(value.name, '位置名称', false).trim();
  if (name.length > 50) throw new Error('位置名称长度超出限制');
  return {
    id: requireString(value.id, '位置 ID', false),
    name,
    parentId:
      value.parentId === null
        ? null
        : requireString(value.parentId, '上级位置 ID', false),
    type: requireString(value.type, '位置类型'),
    imagePath: requireString(value.imagePath, '位置图片'),
    remark: requireString(value.remark, '位置备注'),
    sortOrder: requireInteger(value.sortOrder, '位置排序'),
    createdAt: requireNumber(value.createdAt, '位置创建时间', false),
    updatedAt: requireNumber(value.updatedAt, '位置更新时间', false)
  };
}

function parseItem(value: unknown): ItemRecord {
  if (!isRecord(value)) throw new Error('物品格式不正确');
  requireKeys(
    value,
    [
      'id',
      'name',
      'locationId',
      'category',
      'trackingMode',
      'status',
      'stockLevel',
      'quantity',
      'quantityUnit',
      'imagePath',
      'important',
      'tags',
      'remark',
      'expiryDate',
      'expiryPrecision',
      'expirySourceText',
      'remindDays',
      'reminderSnoozedUntil',
      'lastConfirmedAt',
      'confirmationSource',
      'freshnessWindowDays',
      'closedAt',
      'createdAt',
      'updatedAt'
    ],
    '物品'
  );
  const category = value.category;
  if (category !== 'general' && category !== 'food' && category !== 'medicine') {
    throw new Error('物品分类格式不正确');
  }
  const trackingMode = value.trackingMode;
  if (
    trackingMode !== 'memory' &&
    trackingMode !== 'stock' &&
    trackingMode !== 'expiry'
  ) {
    throw new Error('跟踪方式格式不正确');
  }
  const status = value.status;
  if (
    status !== 'active' &&
    status !== 'finished' &&
    status !== 'discarded' &&
    status !== 'archived'
  ) {
    throw new Error('物品状态格式不正确');
  }
  const stockLevel = value.stockLevel;
  if (
    stockLevel !== 'unknown' &&
    stockLevel !== 'available' &&
    stockLevel !== 'low'
  ) {
    throw new Error('余量状态格式不正确');
  }

  const expiryDate = requireString(value.expiryDate, '过期日期');
  if (expiryDate && !isValidExpiryDate(expiryDate)) {
    throw new Error('过期日期格式不正确');
  }
  const expiryPrecision = value.expiryPrecision;
  if (
    expiryPrecision !== 'none' &&
    expiryPrecision !== 'month' &&
    expiryPrecision !== 'day'
  ) {
    throw new Error('过期日期精度格式不正确');
  }
  if (normalizeExpiryPrecision(expiryPrecision, expiryDate) !== expiryPrecision) {
    throw new Error('过期日期与精度不一致');
  }
  const freshnessWindowDays =
    value.freshnessWindowDays === null
      ? null
      : requireInteger(value.freshnessWindowDays, '记忆复核周期', false);
  if (freshnessWindowDays !== null && freshnessWindowDays > 3650) {
    throw new Error('记忆复核周期超出范围');
  }
  const name = requireString(value.name, '物品名称', false).trim();
  if (name.length > 50) throw new Error('物品名称长度超出限制');
  const remark = requireString(value.remark, '物品备注');
  if (remark.length > 500) throw new Error('物品备注长度超出限制');
  const remindDays = requireInteger(value.remindDays, '提醒天数');
  if (remindDays > 365) throw new Error('提醒天数超出范围');
  const closedAt = requireNumber(value.closedAt, '结束时间');
  if ((status === 'active' && closedAt !== 0) || (status !== 'active' && closedAt === 0)) {
    throw new Error('物品状态与结束时间不一致');
  }

  return {
    id: requireString(value.id, '物品 ID', false),
    name,
    locationId: requireString(value.locationId, '物品位置', false),
    category,
    trackingMode,
    status,
    stockLevel,
    quantity: requireNullablePositiveInteger(value.quantity, '物品数量'),
    quantityUnit: requireString(value.quantityUnit, '数量单位').trim().slice(0, 12),
    imagePath: requireString(value.imagePath, '物品图片'),
    important: requireBoolean(value.important, '重要标记'),
    tags: requireTags(value.tags),
    remark,
    expiryDate,
    expiryPrecision,
    expirySourceText: requireString(value.expirySourceText, '日期原文').slice(0, 100),
    remindDays,
    reminderSnoozedUntil: requireNumber(value.reminderSnoozedUntil, '稍后提醒时间'),
    lastConfirmedAt: requireNumber(value.lastConfirmedAt, '最后确认时间', false),
    confirmationSource: requireSource(value.confirmationSource),
    freshnessWindowDays,
    closedAt,
    createdAt: requireNumber(value.createdAt, '物品创建时间', false),
    updatedAt: requireNumber(value.updatedAt, '物品更新时间', false)
  };
}

function parseActivity(value: unknown): ItemActivity {
  if (!isRecord(value)) throw new Error('活动记录格式不正确');
  requireKeys(
    value,
    [
      'id',
      'itemId',
      'type',
      'source',
      'createdAt',
      'clientOperationId',
      'actorId',
      'summary'
    ],
    '活动记录'
  );
  const type = value.type;
  if (
    type !== 'created' &&
    type !== 'confirmed' &&
    type !== 'moved' &&
    type !== 'stock_level_changed' &&
    type !== 'quantity_corrected' &&
    type !== 'finished' &&
    type !== 'discarded' &&
    type !== 'reopened'
  ) {
    throw new Error('活动类型格式不正确');
  }
  return {
    id: requireString(value.id, '活动 ID', false),
    itemId: requireString(value.itemId, '活动物品 ID', false),
    type,
    source: requireSource(value.source),
    createdAt: requireNumber(value.createdAt, '活动时间', false),
    clientOperationId: requireString(value.clientOperationId, '操作 ID', false),
    actorId: requireString(value.actorId, '操作者 ID', false),
    summary: requireString(value.summary, '活动摘要', false)
  };
}

function parseItemLocationAppearance(value: unknown): ItemLocationAppearance {
  if (!isRecord(value)) throw new Error('曾放位置格式不正确');
  requireKeys(
    value,
    [
      'id',
      'itemId',
      'locationId',
      'locationNameSnapshot',
      'locationPathSnapshot',
      'lastAssociatedAt'
    ],
    '曾放位置'
  );
  return {
    id: requireString(value.id, '曾放位置 ID', false),
    itemId: requireString(value.itemId, '曾放位置物品 ID', false),
    locationId: requireString(value.locationId, '曾放位置 ID', false),
    locationNameSnapshot: requireString(
      value.locationNameSnapshot,
      '曾放位置名称',
      false
    ).slice(0, 50),
    locationPathSnapshot: requireString(
      value.locationPathSnapshot,
      '曾放位置路径',
      false
    ).slice(0, 500),
    lastAssociatedAt: requireNumber(
      value.lastAssociatedAt,
      '曾放位置关联时间',
      false
    )
  };
}

function parseSettings(value: unknown): AppSettings {
  if (!isRecord(value) || !Array.isArray(value.recentSearches)) {
    throw new Error('设置格式不正确');
  }
  requireKeys(value, ['recentSearches', 'lastBackupAt'], '设置');
  if (value.recentSearches.length > 8) throw new Error('最近搜索数量过多');
  const recentSearches = value.recentSearches.map((query) =>
    requireString(query, '最近搜索', false).trim()
  );
  const lastBackupAt =
    value.lastBackupAt === null
      ? null
      : requireNumber(value.lastBackupAt, '最后备份时间', false);
  return { recentSearches, lastBackupAt };
}

export function parseDatabaseSnapshot(value: unknown): Database {
  if (!isRecord(value)) throw new Error('数据库格式不正确');
  const legacy = value.schemaVersion === 1;
  requireKeys(
    value,
    legacy
      ? [
          'schemaVersion',
          'revision',
          'locations',
          'items',
          'activities',
          'settings'
        ]
      : [
          'schemaVersion',
          'revision',
          'locations',
          'items',
          'activities',
          'itemLocationAppearances',
          'settings'
        ],
    '数据库'
  );
  if (!legacy && value.schemaVersion !== SCHEMA_VERSION) {
    throw new Error('数据库版本不支持');
  }
  if (
    !Array.isArray(value.locations) ||
    !Array.isArray(value.items) ||
    !Array.isArray(value.activities) ||
    (!legacy && !Array.isArray(value.itemLocationAppearances))
  ) {
    throw new Error('数据库内容不完整');
  }

  const database: Database = {
    schemaVersion: SCHEMA_VERSION,
    revision: requireInteger(value.revision, '数据库修订号'),
    locations: value.locations.map(parseLocation),
    items: value.items.map(parseItem),
    activities: value.activities.map(parseActivity),
    itemLocationAppearances: legacy
      ? []
      : value.itemLocationAppearances.map(parseItemLocationAppearance),
    settings: parseSettings(value.settings)
  };
  seedCurrentItemLocations(database);
  assertDatabase(database);
  return database;
}

export function assertDatabase(database: Database): void {
  if (database.activities.length > MAX_ACTIVITIES) {
    throw new Error('活动记录数量超出上限');
  }

  const locationIds = new Set<string>();
  for (const location of database.locations) {
    if (locationIds.has(location.id)) throw new Error('位置 ID 重复');
    locationIds.add(location.id);
  }
  for (const location of database.locations) {
    if (location.parentId && !locationIds.has(location.parentId)) {
      throw new Error(`位置“${location.name}”的上级不存在`);
    }
    if (!canMoveLocation(location.id, location.parentId, database.locations)) {
      throw new Error('位置层级存在循环');
    }
  }

  const itemIds = new Set<string>();
  for (const item of database.items) {
    if (itemIds.has(item.id)) throw new Error('物品 ID 重复');
    if (!locationIds.has(item.locationId)) {
      throw new Error(`物品“${item.name}”的存放位置不存在`);
    }
    itemIds.add(item.id);
  }

  const activityIds = new Set<string>();
  for (const activity of database.activities) {
    if (activityIds.has(activity.id)) throw new Error('活动 ID 重复');
    if (!itemIds.has(activity.itemId)) throw new Error('活动对应的物品不存在');
    activityIds.add(activity.id);
  }

  if (
    database.itemLocationAppearances.length >
    MAX_ITEM_LOCATION_APPEARANCES
  ) {
    throw new Error('曾放位置数量超出上限');
  }
  const appearanceIds = new Set<string>();
  const appearanceKeys = new Set<string>();
  for (const appearance of database.itemLocationAppearances) {
    if (appearanceIds.has(appearance.id)) throw new Error('曾放位置 ID 重复');
    if (!itemIds.has(appearance.itemId)) {
      throw new Error('曾放位置对应的物品不存在');
    }
    const key = `${appearance.itemId}\n${appearance.locationId}`;
    if (appearanceKeys.has(key)) throw new Error('物品的曾放位置重复');
    appearanceIds.add(appearance.id);
    appearanceKeys.add(key);
  }
}

function persist(candidate: Database): void {
  const validated = parseDatabaseSnapshot(candidate);
  let mainWritten = false;
  try {
    wx.setStorageSync(STAGING_KEY, validated);
    const staged = parseDatabaseSnapshot(wx.getStorageSync(STAGING_KEY));
    if (staged.revision !== candidate.revision) {
      throw new Error('暂存数据校验失败');
    }
    wx.setStorageSync(STORAGE_KEY, validated);
    mainWritten = true;
  } catch (error) {
    if (!mainWritten) {
      try {
        wx.removeStorageSync(STAGING_KEY);
      } catch (_cleanupError) {
        // 下次启动仍会忽略并清理暂存数据。
      }
    }
    throw error;
  }
  try {
    wx.removeStorageSync(STAGING_KEY);
  } catch (_error) {
    // 主数据已安全写入，残留暂存会在下次启动清理。
  }
}

function commit(candidate: Database): Database {
  const next = clone(candidate);
  next.schemaVersion = SCHEMA_VERSION;
  next.revision = (currentDatabase ? currentDatabase.revision : 0) + 1;
  persist(next);
  currentDatabase = next;
  return clone(next);
}

export function initializeDatabase(): Database {
  if (currentDatabase) return clone(currentDatabase);
  let raw: unknown;
  let defaultsNormalized = false;
  try {
    raw = wx.getStorageSync(STORAGE_KEY);
    currentDatabase = parseDatabaseSnapshot(raw);
    defaultsNormalized = normalizeItemDefaults(currentDatabase);
  } catch (_error) {
    currentDatabase = emptyDatabase();
    persist(currentDatabase);
  }
  if (
    currentDatabase &&
    isRecord(raw) &&
    (raw.schemaVersion !== SCHEMA_VERSION || defaultsNormalized)
  ) {
    try {
      persist(currentDatabase);
    } catch (_error) {
      // 已在内存中完成兼容升级；写入失败时保留原数据，后续修改会再次尝试持久化。
    }
  }
  try {
    wx.removeStorageSync(STAGING_KEY);
  } catch (_error) {
    // 无需阻断启动。
  }
  return clone(currentDatabase);
}

export function getDatabase(): Database {
  return clone(currentDatabase || initializeDatabase());
}

export function clearDatabase(): Database {
  return commit(emptyDatabase());
}

export function createLocation(
  input: Pick<LocationRecord, 'name' | 'parentId' | 'type' | 'imagePath' | 'remark'>
): LocationRecord {
  const database = getDatabase();
  const name = input.name.trim();
  if (!name) throw new Error('请输入位置名称');
  if (
    input.parentId &&
    !database.locations.some((location) => location.id === input.parentId)
  ) {
    throw new Error('上级位置不存在');
  }

  const now = Date.now();
  const location: LocationRecord = {
    id: createId('loc'),
    name,
    parentId: input.parentId,
    type: String(input.type || '').trim(),
    imagePath: String(input.imagePath || ''),
    remark: input.remark.trim(),
    sortOrder: database.locations.length,
    createdAt: now,
    updatedAt: now
  };
  database.locations.push(location);
  commit(database);
  return clone(location);
}

export function updateLocation(
  id: string,
  patch: Partial<
    Pick<LocationRecord, 'name' | 'parentId' | 'type' | 'imagePath' | 'remark'>
  >
): LocationRecord {
  const database = getDatabase();
  const index = database.locations.findIndex((location) => location.id === id);
  if (index < 0) throw new Error('位置不存在');

  const current = database.locations[index];
  const parentId = patch.parentId === undefined ? current.parentId : patch.parentId;
  if (!canMoveLocation(id, parentId, database.locations)) {
    throw new Error('不能移动到当前位置的下级');
  }
  if (
    parentId &&
    !database.locations.some((location) => location.id === parentId)
  ) {
    throw new Error('上级位置不存在');
  }
  const name = patch.name === undefined ? current.name : patch.name.trim();
  if (!name) throw new Error('请输入位置名称');

  const next: LocationRecord = {
    ...current,
    ...patch,
    name,
    parentId,
    type: patch.type === undefined ? current.type : String(patch.type).trim(),
    imagePath:
      patch.imagePath === undefined ? current.imagePath : String(patch.imagePath),
    remark: patch.remark === undefined ? current.remark : patch.remark.trim(),
    updatedAt: Date.now()
  };
  database.locations[index] = next;
  refreshLocationAppearanceSnapshots(database, id);
  commit(database);
  return clone(next);
}

export interface CreateItemInput {
  name: string;
  locationId: string;
  imagePath: string;
  category?: ItemRecord['category'];
  trackingMode?: ItemRecord['trackingMode'];
  stockLevel?: ItemRecord['stockLevel'];
  important?: boolean;
  quantity?: number | null;
  quantityUnit?: string;
  tags?: string[];
  remark?: string;
  expiryDate?: string;
  expiryPrecision?: ItemRecord['expiryPrecision'];
  expirySourceText?: string;
  remindDays?: number;
  freshnessWindowDays?: number | null;
  source?: ConfirmationSource;
}

export function createItem(input: CreateItemInput): ItemRecord {
  const database = getDatabase();
  if (!database.locations.some((location) => location.id === input.locationId)) {
    throw new Error('存放位置不存在');
  }
  const name = input.name.trim();
  if (!name) throw new Error('请输入物品名称');
  const tags = Array.from(
    new Set((input.tags || []).map((tag) => tag.trim()).filter(Boolean))
  ).slice(0, 8);
  const category = input.category
    ? normalizeItemCategory(input.category)
    : inferItemCategory(name, tags);
  const expiryDate = String(input.expiryDate || '');
  if (expiryDate && !isValidExpiryDate(expiryDate)) {
    throw new Error('到期日期格式不正确');
  }
  const trackingMode = expiryDate
    ? 'expiry'
    : input.trackingMode
      ? normalizeTrackingMode(input.trackingMode)
      : inferTrackingMode(category, expiryDate, name, tags);
  const now = Date.now();
  const source = input.source || 'manual';
  const item: ItemRecord = {
    id: createId('item'),
    name,
    locationId: input.locationId,
    category,
    trackingMode,
    status: 'active',
    stockLevel:
      trackingMode === 'memory'
        ? 'unknown'
        : normalizeStockLevel(input.stockLevel || 'available'),
    quantity:
      input.quantity === null || input.quantity === undefined
        ? null
        : Math.max(1, Math.floor(input.quantity)),
    quantityUnit: String(input.quantityUnit || '').trim().slice(0, 12),
    imagePath: String(input.imagePath || ''),
    important:
      input.important === undefined
        ? inferItemImportance(name, tags)
        : Boolean(input.important),
    tags,
    remark: String(input.remark || '').trim(),
    expiryDate,
    expiryPrecision: normalizeExpiryPrecision(input.expiryPrecision, expiryDate),
    expirySourceText: String(input.expirySourceText || '').slice(0, 100),
    remindDays: normalizeRemindDays(input.remindDays),
    reminderSnoozedUntil: 0,
    lastConfirmedAt: now,
    confirmationSource: source,
    freshnessWindowDays:
      input.freshnessWindowDays === null || input.freshnessWindowDays === undefined
        ? null
        : Math.max(1, Math.floor(input.freshnessWindowDays)),
    closedAt: 0,
    createdAt: now,
    updatedAt: now
  };
  database.items.push(item);
  rememberItemLocation(database, item.id, item.locationId, now);
  database.activities.push({
    id: createId('activity'),
    itemId: item.id,
    type: 'created',
    source,
    createdAt: now,
    clientOperationId: createId('operation'),
    actorId: 'local',
    summary: `记录了“${item.name}”`
  });
  if (database.activities.length > MAX_ACTIVITIES) {
    database.activities = database.activities.slice(-MAX_ACTIVITIES);
  }
  commit(database);
  return clone(item);
}

export type ItemMetadataPatch = Partial<
  Pick<
    ItemRecord,
    | 'name'
    | 'imagePath'
    | 'category'
    | 'trackingMode'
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

export function updateItem(id: string, patch: ItemMetadataPatch): ItemRecord {
  const database = getDatabase();
  const index = database.items.findIndex((item) => item.id === id);
  if (index < 0) throw new Error('物品不存在');
  const current = database.items[index];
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
      : Array.from(new Set(patch.tags.map((tag) => tag.trim()).filter(Boolean))).slice(
          0,
          8
        );
  const next: ItemRecord = {
    ...current,
    ...patch,
    name,
    category:
      patch.category === undefined
        ? current.category
        : normalizeItemCategory(patch.category),
    trackingMode: expiryDate
      ? 'expiry'
      : patch.trackingMode === undefined
        ? current.trackingMode
        : normalizeTrackingMode(patch.trackingMode),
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
    updatedAt: Date.now()
  };
  database.items[index] = next;
  commit(database);
  return clone(next);
}

export function deleteItem(id: string): ItemRecord | null {
  const database = getDatabase();
  const index = database.items.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const removed = database.items.splice(index, 1)[0];
  database.activities = database.activities.filter(
    (activity) => activity.itemId !== id
  );
  removeItemAppearances(database, new Set([id]));
  commit(database);
  return clone(removed);
}

export function deleteLocationTree(locationId: string): {
  deletedLocationCount: number;
  deletedItemCount: number;
  imagePaths: string[];
} {
  const database = getDatabase();
  if (!database.locations.some((location) => location.id === locationId)) {
    throw new Error('位置不存在');
  }
  const ids = getDescendantIds(locationId, database.locations, true);
  const locationsToDelete = database.locations.filter((location) =>
    ids.has(location.id)
  );
  const itemsToDelete = database.items.filter((item) => ids.has(item.locationId));
  const itemIds = new Set(itemsToDelete.map((item) => item.id));
  refreshLocationAppearanceSnapshots(database, locationId);
  database.locations = database.locations.filter((location) => !ids.has(location.id));
  database.items = database.items.filter((item) => !ids.has(item.locationId));
  database.activities = database.activities.filter(
    (activity) => !itemIds.has(activity.itemId)
  );
  removeItemAppearances(database, itemIds);
  commit(database);

  return {
    deletedLocationCount: locationsToDelete.length,
    deletedItemCount: itemsToDelete.length,
    imagePaths: locationsToDelete
      .map((location) => location.imagePath)
      .concat(itemsToDelete.map((item) => item.imagePath))
      .filter(Boolean)
  };
}

export function moveContentsAndDeleteLocation(
  locationId: string,
  destinationId: string
): { movedChildren: number; movedItems: number; imagePath: string } {
  const database = getDatabase();
  const location = database.locations.find((candidate) => candidate.id === locationId);
  if (!location) throw new Error('位置不存在');
  if (!database.locations.some((candidate) => candidate.id === destinationId)) {
    throw new Error('目标位置不存在');
  }
  if (getDescendantIds(locationId, database.locations, true).has(destinationId)) {
    throw new Error('不能移动到待删除位置的内部');
  }

  const now = Date.now();
  let movedChildren = 0;
  let movedItems = 0;
  refreshLocationAppearanceSnapshots(database, locationId);
  database.locations = database.locations
    .filter((candidate) => candidate.id !== locationId)
    .map((candidate) => {
      if (candidate.parentId !== locationId) return candidate;
      movedChildren += 1;
      return { ...candidate, parentId: destinationId, updatedAt: now };
    });
  const directlyMovedIds: string[] = [];
  database.items = database.items.map((item) => {
    if (item.locationId !== locationId) return item;
    movedItems += 1;
    directlyMovedIds.push(item.id);
    const next = {
      ...item,
      locationId: destinationId,
      lastConfirmedAt: now,
      confirmationSource: 'manual' as const,
      reminderSnoozedUntil: 0,
      updatedAt: now
    };
    database.activities.push({
      id: createId('activity'),
      itemId: item.id,
      type: 'moved',
      source: 'manual',
      createdAt: now,
      clientOperationId: createId('operation'),
      actorId: 'local',
      summary: `更新了“${item.name}”的位置`
    });
    return next;
  });
  directlyMovedIds.forEach((itemId) => {
    rememberItemLocation(database, itemId, destinationId, now);
  });
  if (database.activities.length > MAX_ACTIVITIES) {
    database.activities = database.activities
      .sort((left, right) => left.createdAt - right.createdAt)
      .slice(-MAX_ACTIVITIES);
  }
  commit(database);
  return { movedChildren, movedItems, imagePath: location.imagePath };
}

export function removePastItemLocation(
  itemId: string,
  appearanceId: string
): void {
  const database = getDatabase();
  const item = database.items.find((candidate) => candidate.id === itemId);
  if (!item) throw new Error('物品不存在');
  const appearance = database.itemLocationAppearances.find(
    (candidate) =>
      candidate.id === appearanceId && candidate.itemId === itemId
  );
  if (!appearance) return;
  if (appearance.locationId === item.locationId) {
    throw new Error('当前位置不能从曾放位置中移除');
  }
  database.itemLocationAppearances =
    database.itemLocationAppearances.filter(
      (candidate) => candidate.id !== appearanceId
    );
  commit(database);
}

export function recordRecentSearch(query: string): void {
  const normalized = query.trim();
  if (!normalized) return;
  const database = getDatabase();
  database.settings.recentSearches = [
    normalized,
    ...database.settings.recentSearches.filter((item) => item !== normalized)
  ].slice(0, 8);
  commit(database);
}

export function clearRecentSearches(): void {
  const database = getDatabase();
  database.settings.recentSearches = [];
  commit(database);
}

export function markBackupCreated(): void {
  const database = getDatabase();
  database.settings.lastBackupAt = Date.now();
  commit(database);
}

export function replaceDatabase(database: Database): Database {
  const candidate = clone(database);
  normalizeItemDefaults(candidate);
  candidate.settings = {
    recentSearches: [],
    lastBackupAt: null
  };
  assertDatabase(candidate);
  return commit(candidate);
}

export function commitDatabaseSnapshot(
  database: Database,
  expectedRevision: number
): Database {
  const current = getDatabase();
  if (current.revision !== expectedRevision) {
    throw new Error('DATABASE_REVISION_CHANGED');
  }
  return commit(database);
}

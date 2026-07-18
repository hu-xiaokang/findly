import type {
  BackupFile,
  BackupItem,
  BackupLocation,
  BackupSummary,
  ParsedBackup
} from '../types/index';
import {
  SCHEMA_VERSION,
  getDatabase,
  parseDatabaseSnapshot
} from './database';

function countTags(items: { tags: string[] }[]): number {
  const tags = new Set<string>();
  items.forEach((item) => item.tags.forEach((tag) => tags.add(tag)));
  return tags.size;
}

function requireRecord(value: unknown, field: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field}格式不正确`);
  }
  return value as Record<string, any>;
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

function requireArray(value: unknown, field: string): any[] {
  if (!Array.isArray(value)) throw new Error(`${field}格式不正确`);
  return value;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`${field}格式不正确`);
  return value;
}

function requireHadImage(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('图片标记格式不正确');
  return value;
}

export function createBackupFile(): BackupFile {
  const database = getDatabase();
  const locations: BackupLocation[] = database.locations.map(
    ({ imagePath, ...location }) => ({
      ...location,
      hadImage: Boolean(imagePath)
    })
  );
  const items: BackupItem[] = database.items.map(({ imagePath, ...item }) => ({
    ...item,
    hadImage: Boolean(imagePath)
  }));

  return {
    app: 'findly-memory',
    formatVersion: 2,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      locations,
      items,
      activities: database.activities,
      itemLocationAppearances: database.itemLocationAppearances
    }
  };
}

export function getBackupSummary(backup: BackupFile): BackupSummary {
  const omittedImageCount =
    backup.data.locations.filter((location) => location.hadImage).length +
    backup.data.items.filter((item) => item.hadImage).length;
  return {
    locationCount: backup.data.locations.length,
    itemCount: backup.data.items.length,
    activityCount: backup.data.activities.length,
    locationAppearanceCount: backup.data.itemLocationAppearances.length,
    tagCount: countTags(backup.data.items),
    omittedImageCount
  };
}

export function parseBackupText(text: string): ParsedBackup {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (_error) {
    throw new Error('文件不是有效的 JSON 备份');
  }

  const raw = requireRecord(value, '备份');
  const legacy = raw.formatVersion === 1 && raw.schemaVersion === 1;
  const current =
    raw.formatVersion === 2 && raw.schemaVersion === SCHEMA_VERSION;
  if (raw.app !== 'findly-memory' || (!legacy && !current)) {
    throw new Error('这不是当前版本“在手边”支持的备份文件');
  }
  requireKeys(
    raw,
    ['app', 'formatVersion', 'schemaVersion', 'exportedAt', 'data'],
    '备份'
  );
  const exportedAt = requireString(raw.exportedAt, '备份时间');
  if (!exportedAt || Number.isNaN(Date.parse(exportedAt))) {
    throw new Error('备份时间格式不正确');
  }
  const data = requireRecord(raw.data, '备份内容');
  requireKeys(
    data,
    legacy
      ? ['locations', 'items', 'activities']
      : [
          'locations',
          'items',
          'activities',
          'itemLocationAppearances'
        ],
    '备份内容'
  );
  const rawLocations = requireArray(data.locations, '位置数据');
  const rawItems = requireArray(data.items, '物品数据');
  const rawActivities = requireArray(data.activities, '活动数据');
  const rawAppearances = legacy
    ? []
    : requireArray(data.itemLocationAppearances, '曾放位置数据');
  if (
    rawLocations.length > 10000 ||
    rawItems.length > 50000 ||
    rawActivities.length > 500 ||
    rawAppearances.length > 5000
  ) {
    throw new Error('备份数据量超出支持范围');
  }

  const locations = rawLocations.map((value) => {
    const location = requireRecord(value, '位置');
    requireHadImage(location.hadImage);
    const { hadImage: _hadImage, ...rest } = location;
    return { ...rest, imagePath: '' };
  });
  const items = rawItems.map((value) => {
    const item = requireRecord(value, '物品');
    requireHadImage(item.hadImage);
    const { hadImage: _hadImage, ...rest } = item;
    return { ...rest, imagePath: '' };
  });

  const database = parseDatabaseSnapshot({
    schemaVersion: legacy ? 1 : SCHEMA_VERSION,
    revision: 0,
    locations,
    items,
    activities: rawActivities,
    ...(legacy ? {} : { itemLocationAppearances: rawAppearances }),
    settings: {
      recentSearches: [],
      lastBackupAt: null
    }
  });
  const backup: BackupFile = {
    app: 'findly-memory',
    formatVersion: 2,
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    data: {
      locations: rawLocations as BackupLocation[],
      items: rawItems as BackupItem[],
      activities: database.activities,
      itemLocationAppearances: database.itemLocationAppearances
    }
  };
  return {
    backup,
    database,
    summary: getBackupSummary(backup)
  };
}

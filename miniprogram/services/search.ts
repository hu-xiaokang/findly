import type { ItemRecord, LocationRecord } from '../types/index';
import {
  buildLocationPath,
  getDescendantIds,
  locationMap
} from '../utils/location';
import { itemStatusLabel } from '../utils/item';
import {
  buildMemoryStatement,
  getMemoryMeta
} from '../utils/memory';
import type { MemoryMeta } from '../utils/memory';

export interface SearchOptions {
  locationId?: string;
  tag?: string;
}

export interface SearchResult {
  item: ItemRecord;
  path: string;
  score: number;
  memory: MemoryMeta;
  statement: string;
  statusLabel: string;
  actions: Array<'confirm' | 'move' | 'stock' | 'finish' | 'reopen'>;
}

function normalize(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/[？?。！!，,]/g, '')
    .replace(/\s+/g, ' ');
}

function simplifyNaturalQuery(value: string): string {
  return normalize(value)
    .replace(/^(请问)?(我家|家里|家中)?(现在)?(还有没有|有没有|还有|有)/, '')
    .replace(/(放在了?哪里|放在哪儿?|在哪里|在哪儿?|还有吗|有吗|吗|呢)$/, '')
    .trim();
}

function nameScore(name: string, query: string): number {
  if (name === query) return 1000;
  if (name.startsWith(query)) return 800;
  if (name.includes(query)) return 600;
  return 0;
}

export function searchItems(
  queryValue: string,
  items: ItemRecord[],
  locations: LocationRecord[],
  options: SearchOptions = {}
): SearchResult[] {
  const query = simplifyNaturalQuery(queryValue);
  const allowedLocations = options.locationId
    ? getDescendantIds(options.locationId, locations, true)
    : null;
  const selectedTag = normalize(options.tag || '');
  const locationsById = locationMap(locations);

  return items
    .filter((item) => !allowedLocations || allowedLocations.has(item.locationId))
    .filter(
      (item) =>
        !selectedTag || item.tags.some((tag) => normalize(tag) === selectedTag)
    )
    .map((item) => {
      const path = buildLocationPath(item.locationId, locations, locationsById);
      const normalizedName = normalize(item.name);
      const directNameScore = query ? nameScore(normalizedName, query) : 0;
      let score = query ? directNameScore : item.status === 'active' ? 1 : 0;
      if (query && item.tags.some((tag) => normalize(tag).includes(query))) {
        score = Math.max(score, 400);
      }
      if (
        (query === '食品' && item.category === 'food') ||
        (query === '药品' && item.category === 'medicine') ||
        (query === '重要物品' && item.important)
      ) {
        score = Math.max(score, 350);
      }
      if (query && normalize(item.remark).includes(query)) {
        score = Math.max(score, 200);
      }
      if (query && normalize(path).includes(query)) {
        score = Math.max(score, 100);
      }
      // 已结束记录只在用户明确按名称查找时出现，避免污染日常浏览。
      if (item.status !== 'active' && directNameScore === 0) score = 0;
      const memory = getMemoryMeta(item);
      const actions: SearchResult['actions'] =
        item.status === 'active'
          ? [
              'confirm',
              'move',
              ...(item.trackingMode === 'memory' ? [] : (['stock'] as const)),
              'finish'
            ]
          : ['reopen'];
      return {
        item,
        path,
        score,
        memory,
        statement: buildMemoryStatement(item, path, memory),
        statusLabel: itemStatusLabel(item.status, item.category),
        actions
      };
    })
    .filter((result) => result.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.item.important) - Number(a.item.important) ||
        b.item.lastConfirmedAt - a.item.lastConfirmedAt
    );
}

export function collectTags(items: ItemRecord[]): string[] {
  const tags = new Set<string>();
  items.forEach((item) => item.tags.forEach((tag) => tags.add(tag)));
  return Array.from(tags).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

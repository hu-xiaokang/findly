import { getDatabase } from './database';
import { buildLocationPath, locationMap } from '../utils/location';
import { normalizeAiLocationDetails } from '../utils/ai-location-normalizer';

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function getExistingLocationPaths(): string[] {
  const database = getDatabase();
  const parentIds = new Set(
    database.locations
      .map((location) => location.parentId)
      .filter((id): id is string => Boolean(id))
  );
  // 只发送叶子路径即可完整表达整棵树，避免再单独发送每个祖先前缀。
  const leaves = database.locations.filter(
    (location) => !parentIds.has(location.id)
  );
  const locationsById = locationMap(database.locations);
  return Array.from(
    new Set(
      leaves
        .map((location) =>
          buildLocationPath(
            location.id,
            database.locations,
            locationsById
          )
        )
        .map((path) =>
          normalizeAiLocationDetails(path.split(' → '), null).segments.join('→')
        )
        .filter(Boolean)
    )
  ).slice(0, 500);
}

export function buildAiContext(
  userText: string,
  includeExistingLocations = true
): {
  currentDate: string;
  timezone: string;
  locale: string;
  existingLocationPaths: string[];
  userText: string;
} {
  const now = new Date();
  return {
    currentDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    timezone: 'Asia/Shanghai',
    locale: 'zh-CN',
    existingLocationPaths: includeExistingLocations
      ? getExistingLocationPaths()
      : [],
    userText
  };
}

export function buildAiLocationContext(description: string): {
  existingLocationPaths: string[];
  description: string;
} {
  return {
    existingLocationPaths: getExistingLocationPaths(),
    description
  };
}

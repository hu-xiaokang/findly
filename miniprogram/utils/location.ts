import type { ItemRecord, LocationRecord } from '../types/index';

export function locationMap(locations: LocationRecord[]): Map<string, LocationRecord> {
  return new Map(locations.map((location) => [location.id, location]));
}

export function buildLocationPath(
  locationId: string,
  locations: LocationRecord[],
  map = locationMap(locations)
): string {
  const names: string[] = [];
  const visited = new Set<string>();
  let current = map.get(locationId);

  while (current && !visited.has(current.id)) {
    names.unshift(current.name);
    visited.add(current.id);
    current = current.parentId ? map.get(current.parentId) : undefined;
  }

  return names.join(' → ');
}

export function getBreadcrumbs(
  locationId: string,
  locations: LocationRecord[],
  map = locationMap(locations)
): LocationRecord[] {
  const result: LocationRecord[] = [];
  const visited = new Set<string>();
  let current = map.get(locationId);

  while (current && !visited.has(current.id)) {
    result.unshift(current);
    visited.add(current.id);
    current = current.parentId ? map.get(current.parentId) : undefined;
  }

  return result;
}

export function getDescendantIds(
  locationId: string,
  locations: LocationRecord[],
  includeSelf = true
): Set<string> {
  const result = new Set<string>();
  if (includeSelf) result.add(locationId);

  let changed = true;
  while (changed) {
    changed = false;
    for (const location of locations) {
      if (
        location.parentId &&
        (location.parentId === locationId || result.has(location.parentId)) &&
        !result.has(location.id)
      ) {
        result.add(location.id);
        changed = true;
      }
    }
  }

  return result;
}

export function canMoveLocation(
  locationId: string,
  nextParentId: string | null,
  locations: LocationRecord[]
): boolean {
  if (!nextParentId) return true;
  if (locationId === nextParentId) return false;
  return !getDescendantIds(locationId, locations, true).has(nextParentId);
}

export function countLocationContents(
  locationId: string,
  locations: LocationRecord[],
  items: ItemRecord[]
): { childCount: number; directItemCount: number; totalItemCount: number } {
  const descendants = getDescendantIds(locationId, locations, true);
  const activeItems = items.filter((item) => item.status === 'active');
  return {
    childCount: locations.filter((location) => location.parentId === locationId).length,
    directItemCount: activeItems.filter((item) => item.locationId === locationId).length,
    totalItemCount: activeItems.filter((item) => descendants.has(item.locationId)).length
  };
}

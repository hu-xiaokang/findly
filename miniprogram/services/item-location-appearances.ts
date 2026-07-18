import type {
  Database,
  ItemLocationAppearance,
  LocationRecord
} from '../types/index';
import { createId } from '../utils/id';
import { buildLocationPath, getDescendantIds } from '../utils/location';

export const MAX_ITEM_LOCATION_APPEARANCES = 5000;

function locationSnapshot(
  locationId: string,
  locations: LocationRecord[]
): { name: string; path: string } {
  const location = locations.find((candidate) => candidate.id === locationId);
  if (!location) return { name: '未知位置', path: '未知位置' };
  return {
    name: location.name,
    path: buildLocationPath(locationId, locations) || location.name
  };
}

function trimAppearances(database: Database): void {
  if (database.itemLocationAppearances.length <= MAX_ITEM_LOCATION_APPEARANCES) {
    return;
  }
  const currentKeys = new Set(
    database.items.map((item) => `${item.id}\n${item.locationId}`)
  );
  const removable = database.itemLocationAppearances
    .filter(
      (appearance) =>
        !currentKeys.has(`${appearance.itemId}\n${appearance.locationId}`)
    )
    .sort((left, right) => left.lastAssociatedAt - right.lastAssociatedAt);
  const removeCount =
    database.itemLocationAppearances.length - MAX_ITEM_LOCATION_APPEARANCES;
  const removedIds = new Set(
    removable.slice(0, removeCount).map((appearance) => appearance.id)
  );
  database.itemLocationAppearances = database.itemLocationAppearances.filter(
    (appearance) => !removedIds.has(appearance.id)
  );
}

export function rememberItemLocation(
  database: Database,
  itemId: string,
  locationId: string,
  associatedAt = Date.now()
): ItemLocationAppearance {
  const snapshot = locationSnapshot(locationId, database.locations);
  const existing = database.itemLocationAppearances.find(
    (appearance) =>
      appearance.itemId === itemId && appearance.locationId === locationId
  );
  if (existing) {
    existing.locationNameSnapshot = snapshot.name;
    existing.locationPathSnapshot = snapshot.path;
    existing.lastAssociatedAt = associatedAt;
    return existing;
  }
  const appearance: ItemLocationAppearance = {
    id: createId('appearance'),
    itemId,
    locationId,
    locationNameSnapshot: snapshot.name,
    locationPathSnapshot: snapshot.path,
    lastAssociatedAt: associatedAt
  };
  database.itemLocationAppearances.push(appearance);
  trimAppearances(database);
  return appearance;
}

export function seedCurrentItemLocations(database: Database): void {
  database.items.forEach((item) => {
    if (
      !database.itemLocationAppearances.some(
        (appearance) =>
          appearance.itemId === item.id &&
          appearance.locationId === item.locationId
      )
    ) {
      rememberItemLocation(
        database,
        item.id,
        item.locationId,
        item.updatedAt || item.createdAt
      );
    }
  });
}

export function refreshLocationAppearanceSnapshots(
  database: Database,
  rootLocationId: string
): void {
  const locationIds = getDescendantIds(
    rootLocationId,
    database.locations,
    true
  );
  database.itemLocationAppearances.forEach((appearance) => {
    if (!locationIds.has(appearance.locationId)) return;
    const snapshot = locationSnapshot(appearance.locationId, database.locations);
    appearance.locationNameSnapshot = snapshot.name;
    appearance.locationPathSnapshot = snapshot.path;
  });
}

export function removeItemAppearances(
  database: Database,
  itemIds: Set<string>
): void {
  database.itemLocationAppearances = database.itemLocationAppearances.filter(
    (appearance) => !itemIds.has(appearance.itemId)
  );
}

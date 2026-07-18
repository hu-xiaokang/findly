export type EntityId = string;
export type ExpiryPrecision = 'none' | 'month' | 'day';
export type ItemCategory = 'general' | 'food' | 'medicine';
export type TrackingMode = 'memory' | 'stock' | 'expiry';
export type ItemStatus = 'active' | 'finished' | 'discarded' | 'archived';
export type StockLevel = 'unknown' | 'available' | 'low';
export type ConfirmationSource = 'manual' | 'ai' | 'search' | 'reminder';
export type ItemActivityType =
  | 'created'
  | 'confirmed'
  | 'moved'
  | 'stock_level_changed'
  | 'quantity_corrected'
  | 'finished'
  | 'discarded'
  | 'reopened';

export interface LocationRecord {
  id: EntityId;
  name: string;
  parentId: EntityId | null;
  type: string;
  imagePath: string;
  remark: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface ItemRecord {
  id: EntityId;
  name: string;
  locationId: EntityId;
  category: ItemCategory;
  trackingMode: TrackingMode;
  status: ItemStatus;
  stockLevel: StockLevel;
  quantity: number | null;
  quantityUnit: string;
  imagePath: string;
  important: boolean;
  tags: string[];
  remark: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  expirySourceText: string;
  remindDays: number;
  reminderSnoozedUntil: number;
  lastConfirmedAt: number;
  confirmationSource: ConfirmationSource;
  freshnessWindowDays: number | null;
  closedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface ItemActivity {
  id: EntityId;
  itemId: EntityId;
  type: ItemActivityType;
  source: ConfirmationSource;
  createdAt: number;
  clientOperationId: string;
  actorId: string;
  summary: string;
}

export interface ItemLocationAppearance {
  id: EntityId;
  itemId: EntityId;
  locationId: EntityId;
  locationNameSnapshot: string;
  locationPathSnapshot: string;
  lastAssociatedAt: number;
}

export interface AppSettings {
  recentSearches: string[];
  lastBackupAt: number | null;
}

export interface Database {
  schemaVersion: number;
  revision: number;
  locations: LocationRecord[];
  items: ItemRecord[];
  activities: ItemActivity[];
  itemLocationAppearances: ItemLocationAppearance[];
  settings: AppSettings;
}

export interface BackupSummary {
  locationCount: number;
  itemCount: number;
  activityCount: number;
  locationAppearanceCount: number;
  tagCount: number;
  omittedImageCount: number;
}

export type BackupLocation = Omit<LocationRecord, 'imagePath'> & {
  hadImage: boolean;
};

export type BackupItem = Omit<ItemRecord, 'imagePath'> & {
  hadImage: boolean;
};

export interface BackupFile {
  app: 'findly-memory';
  formatVersion: 2;
  schemaVersion: 2;
  exportedAt: string;
  data: {
    locations: BackupLocation[];
    items: BackupItem[];
    activities: ItemActivity[];
    itemLocationAppearances: ItemLocationAppearance[];
  };
}

export interface ParsedBackup {
  backup: BackupFile;
  database: Database;
  summary: BackupSummary;
}

export interface SemanticMutation {
  clientOperationId: string;
  actorId: string;
  entityId: string;
  type: string;
  baseRevision: number;
  createdAt: number;
  payload: unknown;
}

export interface AppInstance {
  globalData: {
    pendingBackup: ParsedBackup | null;
  };
}

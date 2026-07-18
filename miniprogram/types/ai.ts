import type {
  Database,
  ExpiryPrecision,
  ItemCategory,
  ItemRecord,
  StockLevel,
  TrackingMode
} from './index';

export type StructuredOutputMode = 'json_schema' | 'json_object' | 'prompt_json';
export type AiOperationType =
  | 'add_item'
  | 'move_item'
  | 'update_item'
  | 'confirm_item'
  | 'set_stock_level'
  | 'finish_item'
  | 'discard_item'
  | 'reopen_item';
export type AiErrorCode =
  | 'NOT_CONFIGURED'
  | 'DOMAIN_NOT_ALLOWED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'AUTH_FAILED'
  | 'MODEL_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'UNSUPPORTED_STRUCTURED_OUTPUT'
  | 'INVALID_MODEL_RESPONSE'
  | 'DRAFT_EXPIRED'
  | 'DATABASE_CHANGED'
  | 'COMMIT_VALIDATION_FAILED';

export interface AiModelConfig {
  version: 1;
  enabled: boolean;
  protocol: 'openai_chat_completions';
  providerPresetId: string;
  baseUrl: string;
  model: string;
  structuredOutputMode: StructuredOutputMode;
  updatedAt: number;
  privacyAcceptedAt: number | null;
  verifiedAt: number | null;
  verifiedSignature: string;
  verifiedSecretUpdatedAt: number | null;
}

export interface AiSecretRecord {
  apiKey: string;
  updatedAt: number;
}

export interface AiProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  customBaseUrl: boolean;
  defaultStructuredOutputMode: StructuredOutputMode;
}

export interface AiQuantity {
  value: number | null;
  unit: string | null;
}

export interface AiExpiry {
  value: string | null;
  precision: ExpiryPrecision;
  originalText: string | null;
}

export interface AiLocationRef {
  segments: string[];
}

export interface AiItemRef {
  name: string;
  qualifiers: string[];
}

export interface AiOperationPayload {
  type: AiOperationType;
  item: AiItemRef;
  category: ItemCategory;
  important: boolean;
  stockLevel: StockLevel | null;
  quantity: AiQuantity | null;
  location: AiLocationRef | null;
  expiry: AiExpiry | null;
  tags: string[];
  remark: string | null;
}

export interface AiProposedOperation extends AiOperationPayload {
  clientOperationId: string;
}

export interface AiModelResponse {
  schemaVersion: 1;
  operations: AiProposedOperation[];
  warnings: string[];
}

export type LocationResolutionStatus =
  | 'matched'
  | 'ambiguous'
  | 'missing'
  | 'proposed_new';

export interface ResolvedLocation {
  status: LocationResolutionStatus;
  matchedLocationId: string | null;
  candidateLocationIds: string[];
  proposedSegments: string[];
  existingParentId: string | null;
}

export type ItemResolutionStatus = 'not_needed' | 'matched' | 'ambiguous' | 'missing';

export interface ResolvedItem {
  status: ItemResolutionStatus;
  selectedItemId: string | null;
  candidateItemIds: string[];
}

export type DuplicateChoice = '' | 'new' | 'merge_quantity';
export type ExistingItemChoice = '' | 'new' | 'move_existing';

export interface ResolvedAiOperation {
  clientOperationId: string;
  type: AiOperationType;
  itemName: string;
  qualifiers: string[];
  quantity: number | null;
  quantityUnit: string;
  quantityProvided: boolean;
  category: ItemCategory;
  trackingMode: TrackingMode;
  stockLevel: StockLevel;
  stockLevelProvided: boolean;
  important: boolean;
  locationSegments: string[];
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  expirySourceText: string;
  remindDays: number;
  tags: string[];
  remark: string;
  remarkProvided: boolean;
  locationResolution: ResolvedLocation | null;
  itemResolution: ResolvedItem;
  acceptCreateLocation: boolean;
  duplicateCandidateId: string | null;
  duplicateChoice: DuplicateChoice;
  sameNameCandidateIds: string[];
  sameNameSelectedItemId: string | null;
  sameNameChoice: ExistingItemChoice;
  warnings: string[];
  issues: string[];
}

export interface AiDraft {
  id: string;
  schemaVersion: 1;
  baseDatabaseRevision: number;
  rawUserText: string;
  modelConfigSnapshot: {
    providerPresetId: string;
    model: string;
  };
  modelWarnings: string[];
  operations: ResolvedAiOperation[];
  createdAt: number;
  expiresAt: number;
}

export interface CreateLocationCommand {
  tempId: string;
  name: string;
  parentLocationId: string | null;
  parentTempId: string | null;
}

export interface CreateItemCommand {
  tempId: string;
  name: string;
  locationId: string | null;
  locationTempId: string | null;
  quantity: number | null;
  quantityUnit: string;
  category: ItemCategory;
  trackingMode: TrackingMode;
  stockLevel: StockLevel;
  important: boolean;
  tags: string[];
  remark: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  expirySourceText: string;
  remindDays: number;
}

export interface UpdateItemCommand {
  itemId: string;
  locationTempId?: string | null;
  patch: Partial<
    Pick<
      ItemRecord,
      | 'name'
      | 'locationId'
      | 'quantity'
      | 'quantityUnit'
      | 'category'
      | 'trackingMode'
      | 'stockLevel'
      | 'important'
      | 'tags'
      | 'remark'
      | 'expiryDate'
      | 'expiryPrecision'
      | 'expirySourceText'
      | 'remindDays'
    >
  >;
}

export interface AiCommitPlan {
  draftId: string;
  baseDatabaseRevision: number;
  createLocations: CreateLocationCommand[];
  createItems: CreateItemCommand[];
  updateItems: UpdateItemCommand[];
  semanticItems: Array<{
    itemId: string;
    type:
      | 'confirm_item'
      | 'set_stock_level'
      | 'finish_item'
      | 'discard_item'
      | 'reopen_item';
    stockLevel: StockLevel | null;
    clientOperationId: string;
  }>;
}

export interface AiCommitResult {
  createdLocationCount: number;
  createdItemCount: number;
  updatedItemCount: number;
  database: Database;
}

export interface AiRequestHandle<T> {
  promise: Promise<T>;
  abort: () => void;
}

export class AiServiceError extends Error {
  code: AiErrorCode;

  constructor(code: AiErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'AiServiceError';
  }
}

import type {
  AiDraft,
  DuplicateChoice,
  ExistingItemChoice,
  ResolvedAiOperation
} from '../../types/ai';
import type { ExpiryPrecision, ItemCategory } from '../../types/index';
import { getAiDraft, saveAiDraft, clearAiDraft } from '../../services/ai-draft';
import {
  recalculateOperationIssues,
  refreshDraftAgainstDatabase,
  resolveLocation
} from '../../services/ai-resolver';
import { buildAiCommitPlan, commitAiDraft } from '../../services/ai-commit';
import { getDatabase } from '../../services/database';
import { buildLocationPath, getBreadcrumbs } from '../../utils/location';
import { normalizeAiLocationDetails } from '../../utils/ai-location-normalizer';

const EXPIRY_PRECISIONS: ExpiryPrecision[] = ['none', 'month', 'day'];
const EXPIRY_PRECISION_LABELS = ['不设置', '仅到月份', '具体日期'];
const ITEM_CATEGORIES: ItemCategory[] = ['general', 'food', 'medicine'];
const ITEM_CATEGORY_LABELS = ['普通物品', '食品', '药品'];
const REMINDER_DAYS = [0, 1, 3, 7, 14, 30];
const REMINDER_LABELS = [
  '过期当天提醒',
  '提前 1 天提醒',
  '提前 3 天提醒',
  '提前 7 天提醒',
  '提前 14 天提醒',
  '提前 30 天提醒'
];

function operationLabel(type: string): string {
  if (type === 'add_item') return '新增物品';
  if (type === 'move_item') return '移动物品';
  if (type === 'confirm_item') return '确认仍在原处';
  if (type === 'set_stock_level') return '更新余量';
  if (type === 'finish_item') return '标记用完';
  if (type === 'discard_item') return '标记丢弃';
  if (type === 'reopen_item') return '恢复记录';
  return '更新物品';
}

function semanticHint(operation: ResolvedAiOperation): string {
  if (operation.type === 'confirm_item') return '确认这条记忆仍然准确';
  if (operation.type === 'set_stock_level') {
    return `余量更新为：${
      operation.stockLevel === 'low'
        ? '不多了'
        : operation.stockLevel === 'available'
          ? '还有'
          : '不确定'
    }`;
  }
  if (operation.type === 'finish_item') return '结束当前记录并保留历史';
  if (operation.type === 'discard_item') return '记为已丢弃并保留历史';
  if (operation.type === 'reopen_item') return '重新开始记录这件物品';
  return '';
}

function decorateDraft(draft: AiDraft): any[] {
  const database = getDatabase();
  return draft.operations.map((operation, index) => {
    const itemCandidates = operation.itemResolution.candidateItemIds
      .map((id) => database.items.find((item) => item.id === id))
      .filter(Boolean)
      .map((item: any) => ({
        id: item.id,
        name: item.name,
        path: buildLocationPath(item.locationId, database.locations)
      }));
    const locationCandidates = operation.locationResolution
      ? operation.locationResolution.candidateLocationIds
          .map((id) => database.locations.find((location) => location.id === id))
          .filter(Boolean)
          .map((location: any) => ({
            id: location.id,
            path: buildLocationPath(location.id, database.locations)
          }))
      : [];
    let locationPath = '';
    let proposedPath = '';
    if (
      operation.locationResolution &&
      operation.locationResolution.matchedLocationId
    ) {
      locationPath = buildLocationPath(
        operation.locationResolution.matchedLocationId,
        database.locations
      );
    }
    if (
      operation.locationResolution &&
      operation.locationResolution.status === 'proposed_new'
    ) {
      const prefix = operation.locationResolution.existingParentId
        ? buildLocationPath(
            operation.locationResolution.existingParentId,
            database.locations
          )
        : '';
      proposedPath = [prefix, ...operation.locationResolution.proposedSegments]
        .filter(Boolean)
        .join(' → ');
    }
    const selectedItem = operation.itemResolution.selectedItemId
      ? database.items.find(
          (item) => item.id === operation.itemResolution.selectedItemId
        )
      : null;
    const sameNameCandidates = operation.sameNameCandidateIds
      .map((id) => database.items.find((item) => item.id === id))
      .filter(Boolean)
      .map((item: any) => ({
        id: item.id,
        name: item.name,
        path: buildLocationPath(item.locationId, database.locations),
        selected: item.id === operation.sameNameSelectedItemId
      }));
    return {
      ...operation,
      index,
      typeLabel: operationLabel(operation.type),
      showDetails:
        operation.type === 'add_item' || operation.type === 'update_item',
      needsLocation:
        operation.type === 'add_item' ||
        operation.type === 'move_item' ||
        (operation.type === 'update_item' &&
          Boolean(operation.locationResolution)),
      canConvertToAdd:
        operation.type === 'move_item' || operation.type === 'update_item',
      semanticHint: semanticHint(operation),
      showStockChoice: operation.type === 'set_stock_level',
      quantityText:
        operation.quantity === null ? '' : String(operation.quantity),
      categoryIndex: Math.max(0, ITEM_CATEGORIES.indexOf(operation.category)),
      tagsText: operation.tags.join('，'),
      itemCandidates,
      locationCandidates,
      locationText: operation.locationSegments.join(' → '),
      locationDirty: false,
      locationPath,
      proposedPath,
      originalItemPath: selectedItem
        ? buildLocationPath(selectedItem.locationId, database.locations)
        : '',
      sameNameCandidates,
      expiryPrecisionIndex: Math.max(
        0,
        EXPIRY_PRECISIONS.indexOf(operation.expiryPrecision)
      ),
      expiryPickerFields:
        operation.expiryPrecision === 'month' ? 'month' : 'day',
      reminderIndex: Math.max(0, REMINDER_DAYS.indexOf(operation.remindDays))
    };
  });
}

Page({
  data: {
    draft: null as AiDraft | null,
    operations: [] as any[],
    modelWarnings: [] as string[],
    expiryPrecisionLabels: EXPIRY_PRECISION_LABELS,
    itemCategoryLabels: ITEM_CATEGORY_LABELS,
    reminderLabels: REMINDER_LABELS,
    canCommit: false,
    issueCount: 0,
    committing: false
  },

  onLoad() {
    try {
      const draft = getAiDraft();
      if (!draft) {
        wx.showToast({ title: '没有待确认的草稿', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 300);
        return;
      }
      const refreshed = refreshDraftAgainstDatabase(draft);
      saveAiDraft(refreshed);
      this.renderDraft(refreshed);
    } catch (error: any) {
      wx.showModal({
        title: '草稿不可用',
        content: error.message || '请重新识别',
        showCancel: false,
        success: () => wx.navigateBack()
      });
    }
  },

  renderDraft(draft: AiDraft) {
    const issueCount = draft.operations.reduce(
      (count, operation) => count + operation.issues.length,
      0
    );
    this.setData({
      draft,
      operations: decorateDraft(draft),
      modelWarnings: draft.modelWarnings,
      issueCount,
      canCommit: draft.operations.length > 0 && issueCount === 0
    });
  },

  saveOperations(operations: ResolvedAiOperation[], refreshAll = false) {
    const current = this.data.draft as AiDraft;
    let draft = { ...current, operations };
    if (refreshAll) draft = refreshDraftAgainstDatabase(draft);
    else {
      const database = getDatabase();
      draft.operations = draft.operations.map((operation) =>
        recalculateOperationIssues(operation, database)
      );
    }
    saveAiDraft(draft);
    this.renderDraft(draft);
  },

  updateOperation(
    index: number,
    mutate: (operation: ResolvedAiOperation) => void,
    refreshAll = false
  ) {
    const operations: ResolvedAiOperation[] = JSON.parse(
      JSON.stringify((this.data.draft as AiDraft).operations)
    );
    if (!operations[index]) return;
    mutate(operations[index]);
    this.saveOperations(operations, refreshAll);
  },

  onFieldInput(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const field = String(event.currentTarget.dataset.field);
    const value = event.detail.value;
    this.updateOperation(
      index,
      (operation) => {
        if (field === 'itemName') operation.itemName = value;
        if (field === 'quantity') {
          operation.quantity = value === '' ? null : Number(value);
          operation.quantityProvided = value !== '';
        }
        if (field === 'quantityUnit') operation.quantityUnit = value;
        if (field === 'tags') {
          operation.tags = Array.from(
            new Set(
              String(value)
                .split(/[,，]/)
                .map((tag) => tag.trim())
                .filter(Boolean)
            )
          ).slice(0, 8);
        }
        if (field === 'remark') {
          operation.remark = value;
          operation.remarkProvided = true;
        }
      },
      field === 'itemName'
    );
  },

  onExpiryPrecisionChange(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const precisionIndex = Number(event.detail.value);
    this.updateOperation(index, (operation) => {
      const precision = EXPIRY_PRECISIONS[precisionIndex];
      operation.expiryPrecision = precision;
      operation.expiryDate =
        precision === 'none'
          ? ''
          : precision === 'month'
            ? operation.expiryDate.slice(0, 7)
            : operation.expiryDate.length === 10
              ? operation.expiryDate
              : '';
      operation.expirySourceText = '';
    });
  },

  onCategoryChange(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const categoryIndex = Number(event.detail.value);
    this.updateOperation(index, (operation) => {
      operation.category = ITEM_CATEGORIES[categoryIndex] || 'general';
    });
  },

  onImportantChange(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    this.updateOperation(index, (operation) => {
      operation.important = Boolean(event.detail.value);
    });
  },

  chooseStockLevel(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const level = String(event.currentTarget.dataset.level);
    this.updateOperation(index, (operation) => {
      operation.stockLevel = level === 'low' ? 'low' : 'available';
      operation.stockLevelProvided = true;
    });
  },

  onExpiryDateChange(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    this.updateOperation(index, (operation) => {
      operation.expiryDate = event.detail.value;
      operation.expirySourceText = '';
    });
  },

  onReminderChange(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const reminderIndex = Number(event.detail.value);
    this.updateOperation(index, (operation) => {
      operation.remindDays = REMINDER_DAYS[reminderIndex] ?? 7;
    });
  },

  onLocationTextInput(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({
      [`operations[${index}].locationText`]: event.detail.value,
      [`operations[${index}].locationDirty`]: true,
      canCommit: false
    });
  },

  applyLocationText(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const viewOperation = (this.data.operations as any[])[index];
    if (!viewOperation) return;
    const segments = String(viewOperation.locationText || '')
      .split(/\s*(?:→|>|\/|\n)\s*/)
      .map((segment) => segment.trim())
      .filter(Boolean);
    const database = getDatabase();
    this.updateOperation(index, (operation) => {
      const normalized = normalizeAiLocationDetails(
        segments,
        operation.remark
      );
      operation.locationSegments = normalized.segments;
      operation.locationResolution = normalized.segments.length
        ? resolveLocation(normalized.segments, database)
        : null;
      operation.remark = normalized.remark;
      operation.remarkProvided =
        operation.remarkProvided || normalized.movedDetails.length > 0;
      operation.warnings = normalized.movedDetails.length
        ? ['已将物品在容器内的方位细节移到备注']
        : [];
      operation.acceptCreateLocation = false;
    });
  },

  chooseLocation(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    wx.navigateTo({
      url: '/pages/location-picker/index?mode=item',
      events: {
        selected: (selection: any) => {
          const database = getDatabase();
          const breadcrumbs = getBreadcrumbs(selection.id, database.locations);
          this.updateOperation(index, (operation) => {
            operation.locationSegments = breadcrumbs.map((item) => item.name);
            operation.locationResolution = {
              status: 'matched',
              matchedLocationId: selection.id,
              candidateLocationIds: [selection.id],
              proposedSegments: [],
              existingParentId:
                breadcrumbs.length > 1
                  ? breadcrumbs[breadcrumbs.length - 2].id
                  : null
            };
            operation.acceptCreateLocation = false;
          });
        }
      }
    });
  },

  selectLocationCandidate(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const id = String(event.currentTarget.dataset.id);
    this.updateOperation(index, (operation) => {
      if (!operation.locationResolution) return;
      if (operation.locationResolution.proposedSegments.length) {
        operation.locationResolution.status = 'proposed_new';
        operation.locationResolution.existingParentId = id;
        operation.locationResolution.matchedLocationId = null;
        operation.locationResolution.candidateLocationIds = [];
        operation.acceptCreateLocation = false;
      } else {
        operation.locationResolution.status = 'matched';
        operation.locationResolution.matchedLocationId = id;
      }
    });
  },

  toggleCreateLocation(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    this.updateOperation(index, (operation) => {
      operation.acceptCreateLocation = !operation.acceptCreateLocation;
    });
  },

  selectItemCandidate(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const id = String(event.currentTarget.dataset.id);
    this.updateOperation(index, (operation) => {
      operation.itemResolution.status = 'matched';
      operation.itemResolution.selectedItemId = id;
    });
  },

  convertToAdd(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    this.updateOperation(index, (operation) => {
      operation.type = 'add_item';
      operation.itemResolution = {
        status: 'not_needed',
        selectedItemId: null,
        candidateItemIds: []
      };
    });
  },

  chooseDuplicate(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const choice = String(event.currentTarget.dataset.choice) as DuplicateChoice;
    this.updateOperation(index, (operation) => {
      operation.duplicateChoice = choice;
    });
  },

  chooseSameNameItem(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const id = String(event.currentTarget.dataset.id);
    this.updateOperation(index, (operation) => {
      operation.sameNameSelectedItemId = id;
    });
  },

  chooseSameNameAction(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    const choice = String(
      event.currentTarget.dataset.choice
    ) as ExistingItemChoice;
    this.updateOperation(index, (operation) => {
      operation.sameNameChoice = choice;
    });
  },

  removeOperation(event: any) {
    const index = Number(event.currentTarget.dataset.index);
    wx.showModal({
      title: '删除这项操作？',
      content: '只会从确认草稿中删除，不会修改现有数据。',
      confirmText: '删除',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (!result.confirm) return;
        const operations = [
          ...(this.data.draft as AiDraft).operations
        ];
        operations.splice(index, 1);
        this.saveOperations(operations);
      }
    });
  },

  cancelDraft() {
    wx.showModal({
      title: '取消这次识别？',
      content: '草稿会被删除，现有位置和物品不受影响。',
      confirmText: '取消识别',
      success: (result: any) => {
        if (!result.confirm) return;
        clearAiDraft();
        wx.navigateBack();
      }
    });
  },

  commit() {
    if (this.data.committing || !this.data.canCommit) return;
    let draft = this.data.draft as AiDraft;
    const database = getDatabase();
    if (database.revision !== draft.baseDatabaseRevision) {
      draft = refreshDraftAgainstDatabase(draft, database);
      saveAiDraft(draft);
      this.renderDraft(draft);
      wx.showModal({
        title: '数据已经变化',
        content: '确认期间位置或物品发生了变化，系统已重新匹配，请再次检查确认单。',
        showCancel: false
      });
      return;
    }

    this.setData({ committing: true });
    try {
      const plan = buildAiCommitPlan(draft, database);
      const result = commitAiDraft(plan);
      wx.showModal({
        title: '录入完成',
        content: `新增 ${result.createdItemCount} 件物品，更新 ${result.updatedItemCount} 件，创建 ${result.createdLocationCount} 个位置。`,
        showCancel: false,
        success: () => wx.switchTab({ url: '/pages/home/index' })
      });
    } catch (error: any) {
      wx.showModal({
        title: '无法入库',
        content: error.message || '写入失败，原有数据没有被修改',
        showCancel: false
      });
    }
    this.setData({ committing: false });
  }
});

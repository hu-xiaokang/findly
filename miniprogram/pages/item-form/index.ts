import {
  createItem,
  getDatabase
} from '../../services/database';
import { updateItemDetails } from '../../services/memory';
import { chooseImage, persistImage, removeImage } from '../../services/images';
import { buildLocationPath } from '../../utils/location';
import { inferTrackingMode } from '../../utils/item';
import type {
  ItemCategory,
  StockLevel,
  TrackingMode
} from '../../types/index';

const REMINDER_DAYS = [0, 1, 3, 7, 14, 30];
const REMINDER_OPTIONS = [
  '过期当天提醒',
  '提前 1 天提醒',
  '提前 3 天提醒',
  '提前 7 天提醒',
  '提前 14 天提醒',
  '提前 30 天提醒'
];
const ITEM_CATEGORIES: ItemCategory[] = ['general', 'food', 'medicine'];
const TRACKING_MODES: TrackingMode[] = ['memory', 'stock', 'expiry'];
const STOCK_LEVELS: StockLevel[] = ['unknown', 'available', 'low'];

function parseTags(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
    )
  ).slice(0, 8);
}

Page({
  data: {
    mode: 'add',
    id: '',
    name: '',
    categoryOptions: ['普通物品', '食品', '药品'],
    categoryIndex: 0,
    trackingOptions: ['只记位置', '记余量', '跟踪到期'],
    trackingIndex: 0,
    trackingTouched: false,
    stockOptions: ['余量不确定', '还有', '不多了'],
    stockIndex: 0,
    important: false,
    locationId: '',
    locationPath: '',
    photoPath: '',
    originalPhotoPath: '',
    photoChanged: false,
    showMore: false,
    quantity: '',
    quantityUnit: '',
    tagsText: '',
    remark: '',
    expiryDate: '',
    expiryPrecisionOptions: ['具体日期', '仅到月份'],
    expiryPrecisionIndex: 0,
    expiryPickerFields: 'day',
    expirySourceText: '',
    reminderOptions: REMINDER_OPTIONS,
    reminderIndex: 3,
    saving: false,
    savedCount: 0,
    focusName: true
  },

  onLoad(options: any) {
    const mode = options.mode === 'edit' ? 'edit' : 'add';
    const database = getDatabase();

    if (mode === 'edit') {
      const id = String(options.id || '');
      const item = database.items.find((candidate) => candidate.id === id);
      if (!item) {
        wx.showToast({ title: '物品不存在', icon: 'none' });
        wx.navigateBack();
        return;
      }
      const reminderIndex = REMINDER_DAYS.indexOf(item.remindDays);
      this.setData({
        mode,
        id,
        name: item.name,
        categoryIndex: Math.max(0, ITEM_CATEGORIES.indexOf(item.category)),
        trackingIndex: Math.max(0, TRACKING_MODES.indexOf(item.trackingMode)),
        trackingTouched: true,
        stockIndex: Math.max(0, STOCK_LEVELS.indexOf(item.stockLevel)),
        important: item.important,
        locationId: item.locationId,
        locationPath: buildLocationPath(item.locationId, database.locations),
        photoPath: item.imagePath,
        originalPhotoPath: item.imagePath,
        showMore: true,
        quantity: item.quantity === null ? '' : String(item.quantity),
        quantityUnit: item.quantityUnit || '',
        tagsText: item.tags.join('，'),
        remark: item.remark,
        expiryDate: item.expiryDate || '',
        expiryPrecisionIndex: item.expiryPrecision === 'month' ? 1 : 0,
        expiryPickerFields: item.expiryPrecision === 'month' ? 'month' : 'day',
        expirySourceText: item.expirySourceText || '',
        reminderIndex: reminderIndex >= 0 ? reminderIndex : 3,
        focusName: false
      });
      wx.setNavigationBarTitle({ title: '编辑物品' });
      return;
    }

    const locationId = String(options.locationId || '');
    const categoryIndex =
      options.category === 'food'
        ? 1
        : options.category === 'medicine'
          ? 2
          : 0;
    this.setData({
      mode,
      categoryIndex,
      trackingIndex: categoryIndex === 0 ? 0 : 1,
      stockIndex: categoryIndex === 0 ? 0 : 1,
      showMore: categoryIndex !== 0,
      locationId,
      locationPath: locationId
        ? buildLocationPath(locationId, database.locations)
        : ''
    });
  },

  onNameInput(event: any) {
    const name = event.detail.value;
    if (this.data.trackingTouched) {
      this.setData({ name });
      return;
    }
    const category =
      ITEM_CATEGORIES[Number(this.data.categoryIndex)] || 'general';
    this.setData({
      name,
      trackingIndex: TRACKING_MODES.indexOf(
        inferTrackingMode(
          category,
          String(this.data.expiryDate || ''),
          name
        )
      )
    });
  },

  onCategoryChange(event: any) {
    const categoryIndex = Number(event.detail.value);
    const suggestedTrackingIndex = categoryIndex === 0 ? 0 : 1;
    this.setData({
      categoryIndex,
      trackingIndex: this.data.trackingTouched
        ? this.data.trackingIndex
        : suggestedTrackingIndex,
      showMore: categoryIndex !== 0 ? true : this.data.showMore
    });
  },

  onTrackingChange(event: any) {
    this.setData({
      trackingIndex: Number(event.detail.value),
      trackingTouched: true,
      showMore: Number(event.detail.value) === 2 ? true : this.data.showMore
    });
  },

  onStockChange(event: any) {
    this.setData({ stockIndex: Number(event.detail.value) });
  },

  onImportantChange(event: any) {
    this.setData({ important: Boolean(event.detail.value) });
  },

  onQuantityInput(event: any) {
    this.setData({ quantity: event.detail.value });
  },

  onQuantityUnitInput(event: any) {
    this.setData({ quantityUnit: event.detail.value });
  },

  onTagsInput(event: any) {
    this.setData({ tagsText: event.detail.value });
  },

  onRemarkInput(event: any) {
    this.setData({ remark: event.detail.value });
  },

  onExpiryChange(event: any) {
    this.setData({
      expiryDate: event.detail.value,
      expirySourceText: '',
      trackingIndex: 2,
      trackingTouched: false
    });
  },

  onExpiryPrecisionChange(event: any) {
    const index = Number(event.detail.value);
    const currentDate = String(this.data.expiryDate || '');
    this.setData({
      expiryPrecisionIndex: index,
      expiryPickerFields: index === 1 ? 'month' : 'day',
      expiryDate:
        index === 1
          ? currentDate.slice(0, 7)
          : currentDate.length === 10
            ? currentDate
            : '',
      expirySourceText: ''
    });
  },

  clearExpiry() {
    const category =
      ITEM_CATEGORIES[Number(this.data.categoryIndex)] || 'general';
    this.setData({
      expiryDate: '',
      expirySourceText: '',
      trackingIndex: this.data.trackingTouched
        ? this.data.trackingIndex
        : TRACKING_MODES.indexOf(
            inferTrackingMode(category, '', String(this.data.name || ''))
          )
    });
  },

  onReminderChange(event: any) {
    this.setData({ reminderIndex: Number(event.detail.value) });
  },

  toggleMore() {
    this.setData({ showMore: !this.data.showMore });
  },

  chooseLocation() {
    wx.navigateTo({
      url: `/pages/location-picker/index?mode=item&startId=${this.data.locationId || ''}`,
      events: {
        selected: (selection: any) => {
          this.setData({
            locationId: selection.id,
            locationPath: selection.path
          });
        }
      }
    });
  },

  async choosePhoto() {
    try {
      const path = await chooseImage();
      this.setData({ photoPath: path, photoChanged: true });
    } catch (error: any) {
      if (error && String(error.errMsg || '').includes('cancel')) return;
      wx.showToast({ title: '照片选择失败', icon: 'none' });
    }
  },

  removePhoto() {
    this.setData({ photoPath: '', photoChanged: true });
  },

  saveAndFinish() {
    this.save(false);
  },

  saveAndContinue() {
    this.save(true);
  },

  finishContinuous() {
    wx.navigateBack();
  },

  async save(continueAdding: boolean) {
    if (this.data.saving) return;
    const name = String(this.data.name || '').trim();
    const locationId = String(this.data.locationId || '');
    const quantityText = String(this.data.quantity || '').trim();
    const quantity = quantityText ? Number(quantityText) : null;
    const tags = parseTags(String(this.data.tagsText || ''));

    if (!name) {
      wx.showToast({ title: '请输入物品名称', icon: 'none' });
      return;
    }
    if (name.length > 50) {
      wx.showToast({ title: '物品名称最多 50 个字', icon: 'none' });
      return;
    }
    if (!locationId) {
      wx.showToast({ title: '请选择存放位置', icon: 'none' });
      return;
    }
    if (
      quantity !== null &&
      (!Number.isInteger(quantity) || quantity <= 0 || quantity > 99999)
    ) {
      wx.showToast({ title: '数量留空或填写 1～99999 的整数', icon: 'none' });
      return;
    }
    if (String(this.data.quantityUnit || '').trim().length > 12) {
      wx.showToast({ title: '数量单位最多 12 个字', icon: 'none' });
      return;
    }
    if (tags.some((tag) => tag.length > 12)) {
      wx.showToast({ title: '每个标签最多 12 个字', icon: 'none' });
      return;
    }
    if (String(this.data.remark || '').length > 500) {
      wx.showToast({ title: '备注最多 500 个字', icon: 'none' });
      return;
    }

    this.setData({ saving: true, focusName: false });
    const originalPhotoPath = String(this.data.originalPhotoPath || '');
    let finalPhotoPath = String(this.data.photoPath || '');
    let persistedNewPhoto = false;

    try {
      if (this.data.photoChanged && finalPhotoPath) {
        finalPhotoPath = await persistImage(
          finalPhotoPath,
          this.data.id || `item_draft_${Date.now()}`
        );
        persistedNewPhoto = true;
      }
      const input: Parameters<typeof createItem>[0] = {
        name,
        locationId,
        imagePath: finalPhotoPath,
        category: ITEM_CATEGORIES[Number(this.data.categoryIndex)] || 'general',
        trackingMode: this.data.trackingTouched
          ? TRACKING_MODES[Number(this.data.trackingIndex)] || 'memory'
          : inferTrackingMode(
              ITEM_CATEGORIES[Number(this.data.categoryIndex)] || 'general',
              String(this.data.expiryDate || ''),
              name,
              tags
            ),
        stockLevel: STOCK_LEVELS[Number(this.data.stockIndex)] || 'unknown',
        important: Boolean(this.data.important),
        quantity,
        quantityUnit: String(this.data.quantityUnit || '').trim(),
        tags,
        remark: String(this.data.remark || '').trim(),
        expiryDate: String(this.data.expiryDate || ''),
        expiryPrecision: this.data.expiryDate
          ? Number(this.data.expiryPrecisionIndex) === 1
            ? 'month'
            : 'day'
          : 'none',
        expirySourceText: String(this.data.expirySourceText || ''),
        remindDays: REMINDER_DAYS[Number(this.data.reminderIndex)] || 0
      };
      if (this.data.mode === 'edit') {
        updateItemDetails(String(this.data.id), input);
      } else {
        createItem(input);
      }
      if (this.data.photoChanged && originalPhotoPath !== finalPhotoPath) {
        removeImage(originalPhotoPath);
      }

      if (continueAdding && this.data.mode === 'add') {
        const savedCount = Number(this.data.savedCount) + 1;
        this.setData({
          name: '',
          categoryIndex: 0,
          trackingIndex: 0,
          trackingTouched: false,
          stockIndex: 0,
          important: false,
          photoPath: '',
          originalPhotoPath: '',
          photoChanged: false,
          quantity: '',
          quantityUnit: '',
          tagsText: '',
          remark: '',
          expiryDate: '',
          expiryPrecisionIndex: 0,
          expiryPickerFields: 'day',
          expirySourceText: '',
          reminderIndex: 3,
          showMore: false,
          saving: false,
          savedCount,
          focusName: true
        });
        wx.showToast({ title: `已添加 ${savedCount} 件`, icon: 'success' });
        return;
      }

      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 350);
    } catch (error: any) {
      if (persistedNewPhoto) removeImage(finalPhotoPath);
      wx.showModal({
        title: '保存失败',
        content: error.message || '请稍后重试',
        showCancel: false
      });
      this.setData({ saving: false });
    }
  }
});

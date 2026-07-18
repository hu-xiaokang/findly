import { deleteItem, getDatabase, updateItem } from '../../services/database';
import { removeImage } from '../../services/images';
import {
  archiveItem,
  confirmItem,
  discardItem,
  finishItem,
  moveAndConfirmItem,
  reopenItem,
  setStockLevel,
  updateItemFacts
} from '../../services/memory';
import { formatDateTime } from '../../utils/date';
import { formatRemindDays, getExpiryMeta } from '../../utils/expiry';
import {
  finishActionLabel,
  itemCategoryLabel,
  itemStatusLabel,
  quantityLabel,
  stockLevelLabel,
  trackingModeLabel
} from '../../utils/item';
import { buildLocationPath } from '../../utils/location';
import { getMemoryMeta } from '../../utils/memory';

Page({
  data: {
    id: '',
    item: null as any,
    locationPath: '',
    updatedLabel: '',
    confirmedLabel: '',
    expiryMeta: null as any,
    memoryMeta: null as any,
    remindLabel: '',
    categoryLabel: '',
    trackingLabel: '',
    statusLabel: '',
    stockLabel: '',
    quantityLabel: '',
    finishLabel: '',
    pastLocationCount: 0,
    pastLocationLabel: '暂无其他位置',
    activities: [] as any[]
  },

  onLoad(options: any) {
    this.setData({ id: String(options.id || '') });
  },

  onShow() {
    this.loadItem();
  },

  loadItem() {
    const database = getDatabase();
    const item = database.items.find((candidate) => candidate.id === this.data.id);
    if (!item) {
      wx.showToast({ title: '物品不存在', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 300);
      return;
    }
    const pastLocationCount = database.itemLocationAppearances.filter(
      (appearance) =>
        appearance.itemId === item.id &&
        appearance.locationId !== item.locationId
    ).length;
    this.setData({
      item,
      locationPath: buildLocationPath(item.locationId, database.locations),
      updatedLabel: formatDateTime(item.updatedAt),
      confirmedLabel: formatDateTime(item.lastConfirmedAt),
      expiryMeta: getExpiryMeta(
        item.expiryDate,
        item.remindDays,
        new Date(),
        item.expiryPrecision
      ),
      memoryMeta: getMemoryMeta(item),
      remindLabel: formatRemindDays(item.remindDays),
      categoryLabel: itemCategoryLabel(item.category),
      trackingLabel: trackingModeLabel(item.trackingMode),
      statusLabel: itemStatusLabel(item.status, item.category),
      stockLabel: stockLevelLabel(item.stockLevel),
      quantityLabel: quantityLabel(item),
      finishLabel: finishActionLabel(item.category, item.trackingMode),
      pastLocationCount,
      pastLocationLabel: pastLocationCount
        ? `还有 ${pastLocationCount} 个不同位置`
        : '暂无其他位置',
      activities: database.activities
        .filter((activity) => activity.itemId === item.id)
        .sort((left, right) => right.createdAt - left.createdAt)
        .slice(0, 5)
        .map((activity) => ({
          ...activity,
          timeLabel: formatDateTime(activity.createdAt)
        }))
    });
    wx.setNavigationBarTitle({ title: item.name });
  },

  previewPhoto() {
    if (!this.data.item || !this.data.item.imagePath) return;
    wx.previewImage({
      current: this.data.item.imagePath,
      urls: [this.data.item.imagePath]
    });
  },

  editItem() {
    wx.navigateTo({
      url: `/pages/item-form/index?mode=edit&id=${this.data.id}`
    });
  },

  confirmHere() {
    try {
      confirmItem(this.data.id);
      wx.showToast({ title: '已确认仍在这里', icon: 'success' });
      this.loadItem();
    } catch (error: any) {
      wx.showToast({ title: error.message || '确认失败', icon: 'none' });
    }
  },

  moveItem() {
    const item = this.data.item;
    if (!item) return;
    wx.navigateTo({
      url: `/pages/location-picker/index?mode=item&startId=${item.locationId}`,
      events: {
        selected: (selection: any) => {
          if (!selection.id || selection.id === item.locationId) return;
          try {
            moveAndConfirmItem(item.id, selection.id);
            wx.showToast({ title: '已更新位置', icon: 'success' });
            this.loadItem();
          } catch (error: any) {
            wx.showModal({
              title: '移动失败',
              content: error.message || '请稍后重试',
              showCancel: false
            });
          }
        }
      }
    });
  },

  openPastLocations() {
    wx.navigateTo({
      url: `/pages/item-locations/index?id=${this.data.id}`
    });
  },

  toggleImportant() {
    const item = this.data.item;
    if (!item) return;
    updateItem(item.id, { important: !item.important });
    wx.showToast({
      title: item.important ? '已取消重要标记' : '已设为重要',
      icon: 'success'
    });
    this.loadItem();
  },

  markAvailable() {
    setStockLevel(this.data.id, 'available');
    wx.showToast({ title: '已确认还有', icon: 'success' });
    this.loadItem();
  },

  markLow() {
    setStockLevel(this.data.id, 'low');
    wx.showToast({ title: '已记为不多了', icon: 'success' });
    this.loadItem();
  },

  remindTomorrow() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(8, 0, 0, 0);
    updateItemFacts(this.data.id, {
      reminderSnoozedUntil: tomorrow.getTime()
    });
    wx.showToast({ title: '明天再提醒', icon: 'success' });
    this.loadItem();
  },

  finishItem() {
    const item = this.data.item;
    if (!item || item.status !== 'active') return;
    wx.showModal({
      title: `确认“${item.name}”${this.data.finishLabel}？`,
      content: '会保留这条历史记忆，需要时可以恢复。',
      confirmText: this.data.finishLabel,
      success: (result: any) => {
        if (!result.confirm) return;
        if (item.trackingMode === 'memory') archiveItem(item.id);
        else finishItem(item.id);
        this.loadItem();
      }
    });
  },

  discardItem() {
    const item = this.data.item;
    if (!item || item.status !== 'active') return;
    wx.showModal({
      title: `确认丢弃“${item.name}”？`,
      content: '会保留这条历史记忆，需要时可以恢复。',
      confirmText: '已丢弃',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (!result.confirm) return;
        discardItem(item.id);
        this.loadItem();
      }
    });
  },

  restoreItem() {
    if (!this.data.item || this.data.item.status === 'active') return;
    reopenItem(this.data.id);
    wx.showToast({ title: '已恢复记录', icon: 'success' });
    this.loadItem();
  },

  deleteItem() {
    const item = this.data.item;
    if (!item) return;
    wx.showModal({
      title: `永久删除“${item.name}”？`,
      content: '物品和它的活动记录都会删除，无法撤销。',
      confirmText: '删除',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (!result.confirm) return;
        try {
          const removed = deleteItem(item.id);
          if (removed) removeImage(removed.imagePath);
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 350);
        } catch (error: any) {
          wx.showModal({
            title: '删除失败',
            content: error.message || '请稍后重试',
            showCancel: false
          });
        }
      }
    });
  }
});

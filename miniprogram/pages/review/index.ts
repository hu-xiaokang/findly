import { getDatabase } from '../../services/database';
import {
  archiveItem,
  confirmItem,
  finishItem,
  getReviewCandidates,
  moveAndConfirmItem,
  skipReviewItem
} from '../../services/memory';
import {
  finishActionLabel,
  quantityLabel
} from '../../utils/item';
import { buildLocationPath } from '../../utils/location';
import { getMemoryMeta } from '../../utils/memory';

Page({
  data: {
    items: [] as any[],
    totalReviewCount: 0
  },

  onShow() {
    this.loadItems();
  },

  loadItems() {
    const database = getDatabase();
    const allCandidates = getReviewCandidates(999);
    this.setData({
      totalReviewCount: allCandidates.length,
      items: allCandidates.slice(0, 5).map((item) => ({
        ...item,
        path: buildLocationPath(item.locationId, database.locations),
        quantityLabel: quantityLabel(item),
        finishLabel: finishActionLabel(item.category, item.trackingMode),
        memoryMeta: getMemoryMeta(item)
      }))
    });
  },

  confirmHere(event: any) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    try {
      confirmItem(id, { source: 'reminder' });
      wx.showToast({ title: '已确认', icon: 'success' });
      this.loadItems();
    } catch (error: any) {
      wx.showToast({ title: error.message || '确认失败', icon: 'none' });
    }
  },

  finishRecord(event: any) {
    const id = String(event.currentTarget.dataset.id || '');
    const item = (this.data.items as any[]).find((candidate) => candidate.id === id);
    if (!item) return;
    wx.showModal({
      title: `确认“${item.name}”${item.finishLabel}？`,
      content: '会结束当前记录并保留历史。',
      confirmText: item.finishLabel,
      success: (result: any) => {
        if (!result.confirm) return;
        if (item.trackingMode === 'memory') {
          archiveItem(id, { source: 'reminder' });
        } else {
          finishItem(id, { source: 'reminder' });
        }
        this.loadItems();
      }
    });
  },

  moveItem(event: any) {
    const id = String(event.currentTarget.dataset.id || '');
    const item = (this.data.items as any[]).find((candidate) => candidate.id === id);
    if (!item) return;
    wx.navigateTo({
      url: `/pages/location-picker/index?mode=item&startId=${item.locationId}`,
      events: {
        selected: (selection: any) => {
          if (!selection.id || selection.id === item.locationId) return;
          try {
            moveAndConfirmItem(id, selection.id, { source: 'reminder' });
            wx.showToast({ title: '位置已更新', icon: 'success' });
            this.loadItems();
          } catch (error: any) {
            wx.showToast({ title: error.message || '移动失败', icon: 'none' });
          }
        }
      }
    });
  },

  skipItem(event: any) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    skipReviewItem(id);
    this.loadItems();
  },

  openItem(event: any) {
    wx.navigateTo({
      url: `/pages/item-detail/index?id=${event.currentTarget.dataset.id}`
    });
  }
});

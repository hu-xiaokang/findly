import { getDatabase, replaceDatabase } from '../../services/database';
import { removeImages } from '../../services/images';
import type { AppInstance, ParsedBackup } from '../../types/index';
import { formatDateTime } from '../../utils/date';

Page({
  data: {
    parsed: null as ParsedBackup | null,
    exportedLabel: '',
    restoring: false
  },

  onLoad() {
    const app = getApp<AppInstance>();
    const parsed = app.globalData.pendingBackup;
    if (!parsed) {
      wx.showToast({ title: '没有待恢复的备份', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 300);
      return;
    }
    const exportedAt = new Date(parsed.backup.exportedAt).getTime();
    this.setData({
      parsed,
      exportedLabel: Number.isFinite(exportedAt)
        ? formatDateTime(exportedAt)
        : parsed.backup.exportedAt
    });
  },

  restore() {
    if (this.data.restoring || !this.data.parsed) return;
    const summary = this.data.parsed.summary;
    wx.showModal({
      title: '覆盖当前数据？',
      content: `当前所有位置和物品将被替换为备份中的 ${summary.locationCount} 个位置、${summary.itemCount} 件物品。此操作无法撤销。`,
      confirmText: '确认恢复',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (result.confirm) this.performRestore();
      }
    });
  },

  performRestore() {
    const parsed = this.data.parsed as ParsedBackup;
    this.setData({ restoring: true });
    const current = getDatabase();
    const oldImagePaths = current.locations
      .map((location) => location.imagePath)
      .concat(current.items.map((item) => item.imagePath))
      .filter(Boolean);

    try {
      replaceDatabase(parsed.database);
      removeImages(oldImagePaths);
      const app = getApp<AppInstance>();
      app.globalData.pendingBackup = null;
      wx.showToast({ title: '恢复成功', icon: 'success' });
      setTimeout(() => {
        wx.reLaunch({ url: '/pages/home/index' });
      }, 450);
    } catch (error: any) {
      this.setData({ restoring: false });
      wx.showModal({
        title: '恢复失败',
        content: `${error.message || '写入失败'}。原有数据没有被修改。`,
        showCancel: false
      });
    }
  },

  onUnload() {
    if (this.data.restoring) return;
    const app = getApp<AppInstance>();
    app.globalData.pendingBackup = null;
  }
});

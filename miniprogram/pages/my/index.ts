import {
  getDatabase,
  markBackupCreated
} from '../../services/database';
import { createBackupFile, parseBackupText } from '../../services/backup';
import { formatDateTime, todayFileDate } from '../../utils/date';
import { getExpiryMeta } from '../../utils/expiry';
import { getAiConfigStatus } from '../../services/ai-config';
import type { AppInstance } from '../../types/index';
import { getReviewCandidates } from '../../services/memory';
import { seedDevelopmentData } from '../../services/dev-seed';
import { removeImages } from '../../services/images';
import { isExpiryManagedItem } from '../../utils/item';

const MAX_BACKUP_SIZE = 4 * 1024 * 1024;

function isDevelopEnvironment(): boolean {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion === 'develop';
  } catch (_error) {
    return false;
  }
}

Page({
  data: {
    locationCount: 0,
    itemCount: 0,
    foodCount: 0,
    tagCount: 0,
    photoCount: 0,
    expiredCount: 0,
    expiringCount: 0,
    aiEnabled: false,
    aiVerified: false,
    aiModel: '',
    lastBackupLabel: '尚未备份',
    exporting: false,
    importing: false,
    reviewCount: 0,
    activityCount: 0,
    locationAppearanceCount: 0,
    isDevelop: false
  },

  onShow() {
    this.loadSummary();
  },

  loadSummary() {
    const database = getDatabase();
    const activeItems = database.items.filter((item) => item.status === 'active');
    const tags = new Set<string>();
    activeItems.forEach((item) => item.tags.forEach((tag) => tags.add(tag)));
    const photoCount =
      database.locations.filter((location) => location.imagePath).length +
      database.items.filter((item) => item.imagePath).length;
    const expiryStates = activeItems
      .filter(isExpiryManagedItem)
      .map((item) => getExpiryMeta(item.expiryDate, item.remindDays));
    const aiStatus = getAiConfigStatus();
    this.setData({
      locationCount: database.locations.length,
      itemCount: activeItems.length,
      foodCount: activeItems.filter((item) => item.category === 'food').length,
      tagCount: tags.size,
      photoCount,
      expiredCount: expiryStates.filter((meta) => meta.state === 'expired').length,
      expiringCount: expiryStates.filter(
        (meta) => meta.state === 'today' || meta.state === 'warning'
      ).length,
      aiEnabled: aiStatus.config.enabled,
      aiVerified: aiStatus.verified,
      aiModel: aiStatus.config.model,
      reviewCount: getReviewCandidates(999).length,
      activityCount: database.activities.length,
      locationAppearanceCount: database.itemLocationAppearances.length,
      isDevelop: isDevelopEnvironment(),
      lastBackupLabel: database.settings.lastBackupAt
        ? formatDateTime(database.settings.lastBackupAt)
        : '尚未备份'
    });
  },

  openExpiry() {
    wx.navigateTo({ url: '/pages/expiry/index' });
  },

  openAiSettings() {
    wx.navigateTo({ url: '/pages/ai-settings/index' });
  },

  openReview() {
    wx.navigateTo({ url: '/pages/review/index' });
  },

  seedData() {
    wx.showModal({
      title: '重建演示数据？',
      content: '仅开发版可用。当前数据和本地照片会被演示数据覆盖。',
      confirmText: '确认重建',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (!result.confirm) return;
        try {
          const current = getDatabase();
          const imagePaths = current.locations
            .map((location) => location.imagePath)
            .concat(current.items.map((item) => item.imagePath))
            .filter(Boolean);
          seedDevelopmentData();
          removeImages(imagePaths);
          wx.showToast({ title: '演示数据已生成', icon: 'success' });
          this.loadSummary();
        } catch (error: any) {
          wx.showToast({ title: error.message || '生成失败', icon: 'none' });
        }
      }
    });
  },

  exportBackup() {
    if (this.data.exporting) return;
    this.setData({ exporting: true });
    const backup = createBackupFile();
    const content = JSON.stringify(backup, null, 2);
    const fileName = `在手边_备份_${todayFileDate()}.json`;
    const filePath = `${wx.env.USER_DATA_PATH}/${fileName}`;

    wx.getFileSystemManager().writeFile({
      filePath,
      data: content,
      encoding: 'utf8',
      success: () => {
        if (typeof wx.shareFileMessage !== 'function') {
          this.setData({ exporting: false });
          wx.showModal({
            title: '当前版本无法转发文件',
            content: '请升级微信后重试。',
            showCancel: false
          });
          return;
        }
        wx.shareFileMessage({
          filePath,
          fileName,
          success: () => {
            markBackupCreated();
            this.setData({ exporting: false });
            this.loadSummary();
            wx.showToast({ title: '备份已导出', icon: 'success' });
          },
          fail: (error: any) => {
            this.setData({ exporting: false });
            if (String(error.errMsg || '').includes('cancel')) return;
            wx.showModal({
              title: '导出失败',
              content: error.errMsg || '无法转发备份文件，请稍后重试。',
              showCancel: false
            });
          }
        });
      },
      fail: (error: any) => {
        this.setData({ exporting: false });
        wx.showModal({
          title: '导出失败',
          content: error.errMsg || '无法生成备份文件。',
          showCancel: false
        });
      }
    });
  },

  importBackup() {
    if (this.data.importing) return;
    this.setData({ importing: true });
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json'],
      success: (result: any) => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file) {
          this.setData({ importing: false });
          return;
        }
        if (file.size > MAX_BACKUP_SIZE) {
          this.setData({ importing: false });
          wx.showModal({
            title: '文件过大',
            content: '请选择不超过 4MB 的文字备份文件。',
            showCancel: false
          });
          return;
        }
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf8',
          success: (readResult: any) => {
            try {
              const parsed = parseBackupText(String(readResult.data || ''));
              const app = getApp<AppInstance>();
              app.globalData.pendingBackup = parsed;
              this.setData({ importing: false });
              wx.navigateTo({ url: '/pages/restore-preview/index' });
            } catch (error: any) {
              this.setData({ importing: false });
              wx.showModal({
                title: '无法读取备份',
                content: error.message || '备份格式不正确。',
                showCancel: false
              });
            }
          },
          fail: (error: any) => {
            this.setData({ importing: false });
            wx.showModal({
              title: '读取失败',
              content: error.errMsg || '无法读取所选文件。',
              showCancel: false
            });
          }
        });
      },
      fail: (error: any) => {
        this.setData({ importing: false });
        if (String(error.errMsg || '').includes('cancel')) return;
        wx.showModal({
          title: '选择文件失败',
          content: error.errMsg || '请稍后重试。',
          showCancel: false
        });
      }
    });
  }
});

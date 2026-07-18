import {
  getDatabase,
  removePastItemLocation
} from '../../services/database';
import { moveAndConfirmItem } from '../../services/memory';
import { buildLocationPath } from '../../utils/location';

Page({
  data: {
    id: '',
    item: null as any,
    currentPath: '',
    canSetCurrent: false,
    appearances: [] as any[]
  },

  onLoad(options: any) {
    this.setData({ id: String(options.id || '') });
  },

  onShow() {
    this.loadAppearances();
  },

  loadAppearances() {
    const database = getDatabase();
    const item = database.items.find(
      (candidate) => candidate.id === this.data.id
    );
    if (!item) {
      wx.showToast({ title: '物品不存在', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 300);
      return;
    }
    const locationMap = new Map(
      database.locations.map((location) => [location.id, location])
    );
    const appearances = database.itemLocationAppearances
      .filter(
        (appearance) =>
          appearance.itemId === item.id &&
          appearance.locationId !== item.locationId
      )
      .sort(
        (left, right) => right.lastAssociatedAt - left.lastAssociatedAt
      )
      .map((appearance) => {
        const location = locationMap.get(appearance.locationId);
        return {
          ...appearance,
          deleted: !location,
          path: location
            ? buildLocationPath(appearance.locationId, database.locations)
            : appearance.locationPathSnapshot ||
              appearance.locationNameSnapshot
        };
      });
    this.setData({
      item,
      currentPath: buildLocationPath(item.locationId, database.locations),
      canSetCurrent: item.status === 'active',
      appearances
    });
    wx.setNavigationBarTitle({ title: `${item.name}放过哪里` });
  },

  useLocation(event: any) {
    const appearanceId = String(event.currentTarget.dataset.id || '');
    const appearance = (this.data.appearances as any[]).find(
      (candidate) => candidate.id === appearanceId
    );
    if (!appearance || appearance.deleted) return;
    if (!this.data.canSetCurrent) {
      wx.showToast({ title: '请先恢复这条物品记录', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '在这里找到了？',
      content: `将“${this.data.item.name}”的当前位置改为“${appearance.path}”。`,
      confirmText: '在这里找到',
      success: (result: any) => {
        if (!result.confirm) return;
        try {
          moveAndConfirmItem(this.data.id, appearance.locationId);
          wx.showToast({ title: '已更新当前位置', icon: 'success' });
          this.loadAppearances();
        } catch (error: any) {
          wx.showToast({
            title: error.message || '更新失败',
            icon: 'none'
          });
        }
      }
    });
  },

  removeLocation(event: any) {
    const appearanceId = String(event.currentTarget.dataset.id || '');
    const appearance = (this.data.appearances as any[]).find(
      (candidate) => candidate.id === appearanceId
    );
    if (!appearance) return;
    wx.showModal({
      title: '移除这个位置？',
      content: `“${appearance.path}”将不再出现在这件物品的曾放位置中。`,
      confirmText: '移除',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (!result.confirm) return;
        try {
          removePastItemLocation(this.data.id, appearanceId);
          wx.showToast({ title: '已移除', icon: 'success' });
          this.loadAppearances();
        } catch (error: any) {
          wx.showToast({
            title: error.message || '移除失败',
            icon: 'none'
          });
        }
      }
    });
  }
});

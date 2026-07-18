import { getDatabase } from '../../services/database';
import {
  confirmItem,
  correctQuantity,
  discardItem,
  finishItem,
  reopenItem,
  setStockLevel,
  updateItemFacts
} from '../../services/memory';
import { getExpiryMeta } from '../../utils/expiry';
import { buildLocationPath } from '../../utils/location';
import {
  finishActionLabel,
  isExpiryManagedItem,
  itemStatusLabel,
  quantityLabel
} from '../../utils/item';

function decorate(item: any, locations: any[], now: number) {
  const expiryMeta = getExpiryMeta(
    item.expiryDate,
    item.remindDays,
    new Date(now),
    item.expiryPrecision
  );
  const snoozed = Number(item.reminderSnoozedUntil || 0) > now;
  return {
    ...item,
    path: buildLocationPath(item.locationId, locations),
    quantityLabel: quantityLabel(item),
    expiryMeta,
    snoozed,
    statusLabel: itemStatusLabel(item.status, item.category),
    finishLabel: finishActionLabel(item.category, item.trackingMode),
    processedLabel: item.closedAt
      ? new Date(item.closedAt).toLocaleDateString('zh-CN')
      : ''
  };
}

Page({
  data: {
    tab: 'urgent',
    urgentCount: 0,
    todayCount: 0,
    sevenDayCount: 0,
    missingDateCount: 0,
    activeFoodCount: 0,
    processedCount: 0,
    items: [] as any[],
    hasLocations: false
  },

  onShow() {
    this.loadItems();
  },

  loadItems() {
    const database = getDatabase();
    const now = Date.now();
    const foodItems = database.items
      .filter(isExpiryManagedItem)
      .map((item) => decorate(item, database.locations, now));
    const activeFoods = foodItems
      .filter((item) => item.status === 'active')
      .sort(
        (a, b) =>
          a.expiryMeta.sortValue - b.expiryMeta.sortValue ||
          b.updatedAt - a.updatedAt
      );
    const urgentFoods = activeFoods.filter(
      (item) => item.expiryMeta.shouldRemind && !item.snoozed
    );
    const processedFoods = foodItems
      .filter((item) => item.status !== 'active')
      .sort((a, b) => b.closedAt - a.closedAt);

    const todayCount = urgentFoods.filter(
      (item) =>
        item.expiryMeta.state === 'expired' ||
        item.expiryMeta.state === 'today'
    ).length;
    const sevenDayCount = urgentFoods.filter(
      (item) =>
        item.expiryMeta.daysLeft !== null &&
        item.expiryMeta.daysLeft > 0 &&
        item.expiryMeta.daysLeft <= 7
    ).length;
    const missingDateFoods = activeFoods.filter(
      (item) => item.expiryMeta.state === 'none'
    );
    const missingDateCount = missingDateFoods.length;
    let tab = String(this.data.tab);
    if (tab === 'urgent' && !urgentFoods.length) {
      tab = missingDateFoods.length ? 'missing' : 'all';
    }
    if (tab === 'missing' && !missingDateFoods.length) {
      tab = urgentFoods.length ? 'urgent' : 'all';
    }

    (this as any)._urgentFoods = urgentFoods;
    (this as any)._missingDateFoods = missingDateFoods;
    (this as any)._activeFoods = activeFoods;
    (this as any)._processedFoods = processedFoods;
    this.setData(
      {
        tab,
        urgentCount: urgentFoods.length,
        todayCount,
        sevenDayCount,
        missingDateCount,
        activeFoodCount: activeFoods.length,
        processedCount: processedFoods.length,
        hasLocations: database.locations.length > 0
      },
      () => this.applyTab()
    );
  },

  applyTab() {
    const tab = String(this.data.tab);
    const items =
      tab === 'urgent'
        ? (this as any)._urgentFoods || []
        : tab === 'missing'
          ? (this as any)._missingDateFoods || []
        : tab === 'processed'
          ? (this as any)._processedFoods || []
          : (this as any)._activeFoods || [];
    this.setData({ items });
  },

  changeTab(event: any) {
    this.setData({ tab: event.currentTarget.dataset.tab }, () => this.applyTab());
  },

  openItem(event: any) {
    wx.navigateTo({
      url: `/pages/item-detail/index?id=${event.currentTarget.dataset.id}`
    });
  },

  editExpiry(event: any) {
    wx.navigateTo({
      url: `/pages/item-form/index?mode=edit&id=${event.currentTarget.dataset.id}`
    });
  },

  addFood() {
    if (!this.data.hasLocations) {
      wx.showModal({
        title: '先创建一个位置',
        content: '可以先创建“冰箱”“厨房柜子”等食品存放位置。',
        confirmText: '创建位置',
        success: (result: any) => {
          if (result.confirm) {
            wx.navigateTo({
              url: '/pages/location-form/index?mode=add&continueToItem=1'
            });
          }
        }
      });
      return;
    }
    wx.navigateTo({ url: '/pages/item-form/index?mode=add&category=food' });
  },

  markConsumed(event: any) {
    const item = this.findItem(event);
    if (!item || item.expiryMeta.state === 'expired') return;
    wx.showModal({
      title: `确认“${item.name}”${item.finishLabel}？`,
      content: '确认后会结束当前记录，并保留这条历史记忆。',
      confirmText: item.finishLabel,
      success: (result: any) => {
        if (!result.confirm) return;
        finishItem(item.id, { source: 'reminder' });
        wx.showToast({ title: `已标记${item.finishLabel}`, icon: 'success' });
        this.loadItems();
      }
    });
  },

  confirmStillHere(event: any) {
    const item = this.findItem(event);
    if (!item) return;
    confirmItem(item.id, { source: 'reminder' });
    wx.showToast({ title: '已确认还在', icon: 'success' });
    this.loadItems();
  },

  markLow(event: any) {
    const item = this.findItem(event);
    if (!item) return;
    setStockLevel(item.id, 'low', { source: 'reminder' });
    wx.showToast({ title: '已记为不多了', icon: 'success' });
    this.loadItems();
  },

  markDiscarded(event: any) {
    const item = this.findItem(event);
    if (!item) return;
    wx.showModal({
      title: `确认丢弃“${item.name}”？`,
      content: '确认后会结束当前记录，并保留这条历史记忆。',
      confirmText: '已丢弃',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (!result.confirm) return;
        discardItem(item.id, { source: 'reminder' });
        wx.showToast({ title: '已标记丢弃', icon: 'success' });
        this.loadItems();
      }
    });
  },

  updateRemaining(event: any) {
    const item = this.findItem(event);
    if (!item) return;
    wx.showModal({
      title: `“${item.name}”还剩多少？`,
      content: `当前记录 ${item.quantityLabel}`,
      editable: true,
      placeholderText: '输入剩余数量',
      confirmText: '更新数量',
      success: (result: any) => {
        if (!result.confirm) return;
        const quantity = Number(String(result.content || '').trim());
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99999) {
          wx.showToast({ title: '请输入有效的整数数量', icon: 'none' });
          return;
        }
        correctQuantity(item.id, quantity, undefined, { source: 'reminder' });
        wx.showToast({ title: '数量已更新', icon: 'success' });
        this.loadItems();
      }
    });
  },

  remindTomorrow(event: any) {
    const item = this.findItem(event);
    if (!item) return;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(8, 0, 0, 0);
    updateItemFacts(
      item.id,
      { reminderSnoozedUntil: tomorrow.getTime() },
      { source: 'reminder' }
    );
    wx.showToast({ title: '明天再提醒', icon: 'success' });
    this.loadItems();
  },

  restoreItem(event: any) {
    const item = this.findItem(event);
    if (!item) return;
    reopenItem(item.id, { source: 'reminder' });
    wx.showToast({ title: '已恢复记录', icon: 'success' });
    this.loadItems();
  },

  findItem(event: any): any {
    const id = String(event.currentTarget.dataset.id);
    return (this.data.items as any[]).find((item) => item.id === id);
  }
});

import {
  deleteLocationTree,
  getDatabase,
  moveContentsAndDeleteLocation
} from '../../services/database';
import {
  confirmItems,
  moveAndConfirmItems
} from '../../services/memory';
import { removeImage, removeImages } from '../../services/images';
import { formatDateTime } from '../../utils/date';
import { getExpiryMeta } from '../../utils/expiry';
import {
  countLocationContents,
  getBreadcrumbs
} from '../../utils/location';
import { getMemoryMeta } from '../../utils/memory';
import { quantityLabel } from '../../utils/item';

Page({
  data: {
    id: '',
    location: null as any,
    breadcrumbs: [] as any[],
    children: [] as any[],
    items: [] as any[],
    directItemCount: 0,
    totalItemCount: 0,
    batchMode: false,
    selectedIds: [] as string[]
  },

  onLoad(options: any) {
    this.setData({ id: String(options.id || '') });
  },

  onShow() {
    this.loadLocation();
  },

  loadLocation() {
    const database = getDatabase();
    const location = database.locations.find(
      (candidate) => candidate.id === this.data.id
    );
    if (!location) {
      wx.showToast({ title: '位置不存在', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 300);
      return;
    }
    const counts = countLocationContents(
      location.id,
      database.locations,
      database.items
    );
    const children = database.locations
      .filter((candidate) => candidate.parentId === location.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
      .map((child) => ({
        ...child,
        ...countLocationContents(child.id, database.locations, database.items)
      }));
    const items = database.items
      .filter(
        (item) =>
          item.status === 'active' && item.locationId === location.id
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((item) => ({
        ...item,
        selected: false,
        updatedLabel: formatDateTime(item.updatedAt),
        memoryMeta: getMemoryMeta(item),
        quantityLabel: quantityLabel(item),
        expiryMeta: getExpiryMeta(item.expiryDate, item.remindDays)
      }));

    this.setData({
      location,
      breadcrumbs: getBreadcrumbs(location.id, database.locations),
      children,
      items,
      directItemCount: counts.directItemCount,
      totalItemCount: counts.totalItemCount,
      batchMode: false,
      selectedIds: []
    });
    wx.setNavigationBarTitle({ title: location.name });
  },

  previewPhoto() {
    const location = this.data.location;
    if (!location || !location.imagePath) return;
    wx.previewImage({ current: location.imagePath, urls: [location.imagePath] });
  },

  goRoot() {
    wx.switchTab({ url: '/pages/locations/index' });
  },

  openBreadcrumb(event: any) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || id === this.data.id) return;
    wx.redirectTo({ url: `/pages/location-detail/index?id=${id}` });
  },

  openChild(event: any) {
    wx.navigateTo({
      url: `/pages/location-detail/index?id=${event.currentTarget.dataset.id}`
    });
  },

  addChild() {
    wx.navigateTo({
      url: `/pages/location-form/index?mode=add&parentId=${this.data.id}`
    });
  },

  addItem() {
    wx.navigateTo({
      url: `/pages/item-form/index?mode=add&locationId=${this.data.id}`
    });
  },

  editLocation() {
    wx.navigateTo({
      url: `/pages/location-form/index?mode=edit&id=${this.data.id}`
    });
  },

  openItem(event: any) {
    const id = String(event.currentTarget.dataset.id);
    if (this.data.batchMode) {
      this.toggleSelectById(id);
      return;
    }
    wx.navigateTo({ url: `/pages/item-detail/index?id=${id}` });
  },

  toggleBatch() {
    if (!this.data.items.length) {
      wx.showToast({ title: '当前位置没有可处理的物品', icon: 'none' });
      return;
    }
    const next = !this.data.batchMode;
    this.setData({
      batchMode: next,
      selectedIds: [],
      items: (this.data.items as any[]).map((item) => ({
        ...item,
        selected: false
      }))
    });
  },

  toggleSelectById(id: string) {
    const selected = new Set<string>(this.data.selectedIds as string[]);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    this.setData({
      selectedIds: Array.from(selected),
      items: (this.data.items as any[]).map((item) => ({
        ...item,
        selected: selected.has(item.id)
      }))
    });
  },

  selectAll() {
    const items = this.data.items as any[];
    const allSelected = this.data.selectedIds.length === items.length;
    const selectedIds = allSelected ? [] : items.map((item) => item.id);
    const selected = new Set(selectedIds);
    this.setData({
      selectedIds,
      items: items.map((item) => ({ ...item, selected: selected.has(item.id) }))
    });
  },

  moveSelected() {
    const selectedIds = this.data.selectedIds as string[];
    if (!selectedIds.length) {
      wx.showToast({ title: '请先选择物品', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: `/pages/location-picker/index?mode=item&startId=${this.data.id}`,
      events: {
        selected: (selection: any) => {
          if (!selection.id || selection.id === this.data.id) {
            if (selection.id === this.data.id) {
              wx.showToast({ title: '物品已在当前位置', icon: 'none' });
            }
            return;
          }
          try {
            const count = moveAndConfirmItems(selectedIds, selection.id);
            wx.showToast({ title: `已移动 ${count} 件`, icon: 'success' });
            this.loadLocation();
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

  confirmSelected() {
    const selectedIds = this.data.selectedIds as string[];
    if (!selectedIds.length) {
      wx.showToast({ title: '请先选择物品', icon: 'none' });
      return;
    }
    try {
      const count = confirmItems(selectedIds);
      wx.showToast({ title: `已确认 ${count} 件`, icon: 'success' });
      this.loadLocation();
    } catch (error: any) {
      wx.showToast({ title: error.message || '确认失败', icon: 'none' });
    }
  },

  deleteLocation() {
    const location = this.data.location;
    if (!location) return;
    const hasContents = this.data.children.length > 0 || this.data.directItemCount > 0;
    if (!hasContents) {
      wx.showModal({
        title: `删除“${location.name}”？`,
        content: '删除后无法撤销。',
        confirmText: '删除',
        confirmColor: '#B74B43',
        success: (result: any) => {
          if (result.confirm) this.performDeleteTree();
        }
      });
      return;
    }

    wx.showActionSheet({
      itemList: ['搬走内容后删除', '删除位置及全部内容'],
      success: (result: any) => {
        if (result.tapIndex === 0) this.chooseDestinationAndDelete();
        if (result.tapIndex === 1) this.confirmDeleteTree();
      }
    });
  },

  chooseDestinationAndDelete() {
    wx.navigateTo({
      url: `/pages/location-picker/index?mode=moveContents&excludeId=${this.data.id}`,
      events: {
        selected: (selection: any) => {
          if (!selection.id) return;
          wx.showModal({
            title: '搬走内容并删除？',
            content: `物品和子位置会移动到“${selection.path}”，原位置随后删除。`,
            confirmText: '确认',
            success: (result: any) => {
              if (!result.confirm) return;
              try {
                const moved = moveContentsAndDeleteLocation(
                  this.data.id,
                  selection.id
                );
                removeImage(moved.imagePath);
                wx.showToast({ title: '已搬走并删除', icon: 'success' });
                setTimeout(() => wx.navigateBack(), 350);
              } catch (error: any) {
                wx.showModal({
                  title: '操作失败',
                  content: error.message || '请稍后重试',
                  showCancel: false
                });
              }
            }
          });
        }
      }
    });
  },

  confirmDeleteTree() {
    wx.showModal({
      title: '删除全部内容？',
      content: `将删除 ${this.data.children.length} 个直接子位置及整个下级结构，共 ${this.data.totalItemCount} 件物品。此操作无法撤销。`,
      confirmText: '全部删除',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (result.confirm) this.performDeleteTree();
      }
    });
  },

  performDeleteTree() {
    try {
      const result = deleteLocationTree(this.data.id);
      removeImages(result.imagePaths);
      wx.showToast({
        title: `已删除 ${result.deletedItemCount} 件物品`,
        icon: 'success'
      });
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

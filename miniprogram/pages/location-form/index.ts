import {
  createLocation,
  getDatabase,
  updateLocation
} from '../../services/database';
import { chooseImage, persistImage, removeImage } from '../../services/images';
import { buildLocationPath, getDescendantIds } from '../../utils/location';

const TYPE_OPTIONS = ['房间', '柜子', '抽屉', '箱子', '架子', '袋子', '其他'];

Page({
  data: {
    mode: 'add',
    id: '',
    name: '',
    parentId: '',
    parentPath: '全部位置',
    typeOptions: TYPE_OPTIONS,
    typeIndex: -1,
    type: '',
    remark: '',
    photoPath: '',
    originalPhotoPath: '',
    photoChanged: false,
    saving: false
  },

  onLoad(options: any) {
    (this as any)._continueToItem = options.continueToItem === '1';
    const mode = options.mode === 'edit' ? 'edit' : 'add';
    const id = String(options.id || '');
    const database = getDatabase();

    if (mode === 'edit') {
      const location = database.locations.find((candidate) => candidate.id === id);
      if (!location) {
        wx.showToast({ title: '位置不存在', icon: 'none' });
        wx.navigateBack();
        return;
      }
      const typeIndex = TYPE_OPTIONS.indexOf(location.type);
      this.setData({
        mode,
        id,
        name: location.name,
        parentId: location.parentId || '',
        parentPath: location.parentId
          ? buildLocationPath(location.parentId, database.locations)
          : '全部位置',
        type: location.type,
        typeIndex,
        remark: location.remark,
        photoPath: location.imagePath,
        originalPhotoPath: location.imagePath
      });
      wx.setNavigationBarTitle({ title: '编辑位置' });
      return;
    }

    const parentId = String(options.parentId || '');
    this.setData({
      mode,
      parentId,
      parentPath: parentId
        ? buildLocationPath(parentId, database.locations)
        : '全部位置'
    });
  },

  onNameInput(event: any) {
    this.setData({ name: event.detail.value });
  },

  onRemarkInput(event: any) {
    this.setData({ remark: event.detail.value });
  },

  onTypeChange(event: any) {
    const typeIndex = Number(event.detail.value);
    this.setData({ typeIndex, type: TYPE_OPTIONS[typeIndex] });
  },

  chooseParent() {
    const exclude = this.data.mode === 'edit' ? `&excludeId=${this.data.id}` : '';
    wx.navigateTo({
      url: `/pages/location-picker/index?mode=parent&allowRoot=1&startId=${this.data.parentId || ''}${exclude}`,
      events: {
        selected: (selection: any) => {
          this.setData({
            parentId: selection.id,
            parentPath: selection.path
          });
        }
      }
    });
  },

  openAiLocationCreate() {
    wx.navigateTo({ url: '/pages/ai-location-input/index' });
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

  save() {
    if (this.data.saving) return;
    const name = String(this.data.name || '').trim();
    if (!name) {
      wx.showToast({ title: '请输入位置名称', icon: 'none' });
      return;
    }
    if (name.length > 30) {
      wx.showToast({ title: '位置名称最多 30 个字', icon: 'none' });
      return;
    }
    if (String(this.data.remark || '').length > 500) {
      wx.showToast({ title: '备注最多 500 个字', icon: 'none' });
      return;
    }

    const database = getDatabase();
    const duplicate = database.locations.find(
      (location) =>
        location.id !== this.data.id &&
        (location.parentId || '') === (this.data.parentId || '') &&
        location.name.trim() === name
    );
    if (duplicate) {
      wx.showModal({
        title: '已有同名位置',
        content: `当前层级已有“${name}”，仍然保存吗？`,
        confirmText: '仍然保存',
        success: (result: any) => {
          if (result.confirm) this.performSave();
        }
      });
      return;
    }
    this.performSave();
  },

  async performSave() {
    if (this.data.saving) return;
    this.setData({ saving: true });
    const originalPhotoPath = String(this.data.originalPhotoPath || '');
    let finalPhotoPath = String(this.data.photoPath || '');
    let persistedNewPhoto = false;

    try {
      if (this.data.photoChanged && finalPhotoPath) {
        finalPhotoPath = await persistImage(
          finalPhotoPath,
          this.data.id || `loc_draft_${Date.now()}`
        );
        persistedNewPhoto = true;
      }

      const input = {
        name: String(this.data.name).trim(),
        parentId: this.data.parentId ? String(this.data.parentId) : null,
        type: String(this.data.type || ''),
        imagePath: finalPhotoPath,
        remark: String(this.data.remark || '').trim()
      };
      let savedLocation: any;
      if (this.data.mode === 'edit') {
        savedLocation = updateLocation(String(this.data.id), input);
      } else {
        savedLocation = createLocation(input);
      }

      if (this.data.photoChanged && originalPhotoPath !== finalPhotoPath) {
        removeImage(originalPhotoPath);
      }
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => {
        if ((this as any)._continueToItem && this.data.mode === 'add') {
          wx.redirectTo({
            url: `/pages/item-form/index?mode=add&locationId=${savedLocation.id}`
          });
          return;
        }
        wx.navigateBack();
      }, 350);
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

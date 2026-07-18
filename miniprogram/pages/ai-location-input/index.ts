import { getAiConfigStatus } from '../../services/ai-config';
import { getDatabase } from '../../services/database';
import { recognizeAiLocationStructure } from '../../services/ai-location-client';
import { resolveAiLocationResponse } from '../../services/ai-location-resolver';
import { saveAiLocationDraft } from '../../services/ai-location-draft';

Page({
  data: {
    description: '',
    recognizing: false,
    ready: false,
    locationCount: 0
  },

  onShow() {
    const status = getAiConfigStatus();
    this.setData({
      ready: status.verified,
      locationCount: getDatabase().locations.length
    });
  },

  onDescriptionInput(event: any) {
    this.setData({ description: event.detail.value });
  },

  useExample() {
    this.setData({
      description:
        '家里有主卧、次卧和厨房。主卧有衣柜和床头柜，衣柜里有文件袋；厨房有橱柜和置物架。'
    });
  },

  openSettings() {
    wx.navigateTo({ url: '/pages/ai-settings/index' });
  },

  recognize() {
    if (this.data.recognizing) return;
    if (!this.data.ready) {
      wx.showModal({
        title: '先完成 AI 设置',
        content: '需要填写模型名称和 API Key，并通过验证。',
        confirmText: '去设置',
        success: (result: any) => {
          if (result.confirm) this.openSettings();
        }
      });
      return;
    }
    const description = String(this.data.description || '').trim();
    if (!description) {
      wx.showToast({ title: '请描述空间结构', icon: 'none' });
      return;
    }
    if (description.length > 2000) {
      wx.showToast({ title: '最多输入 2000 个字符', icon: 'none' });
      return;
    }
    this.setData({ recognizing: true });
    const request = recognizeAiLocationStructure(description);
    (this as any)._request = request;
    request.promise
      .then((response) => {
        const draft = resolveAiLocationResponse(response, description);
        saveAiLocationDraft(draft);
        wx.navigateTo({ url: '/pages/ai-location-confirm/index' });
      })
      .catch((error: any) => {
        if (String(error.message || '').includes('已取消')) return;
        wx.showModal({
          title: '识别失败',
          content: error.message || '请检查模型设置后重试',
          showCancel: false
        });
      })
      .finally(() => this.setData({ recognizing: false }));
  },

  cancelRecognition() {
    const request = (this as any)._request;
    if (request && request.abort) request.abort();
    this.setData({ recognizing: false });
  },

  onUnload() {
    if (this.data.recognizing) this.cancelRecognition();
  }
});

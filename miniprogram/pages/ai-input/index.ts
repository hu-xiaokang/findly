import { getAiConfigStatus } from '../../services/ai-config';
import { recognizeAiText } from '../../services/ai-client';
import { resolveAiResponse } from '../../services/ai-resolver';
import { saveAiDraft } from '../../services/ai-draft';
import { getDatabase } from '../../services/database';

Page({
  data: {
    text: '',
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

  onTextInput(event: any) {
    this.setData({ text: event.detail.value });
  },

  useExample(event: any) {
    this.setData({ text: event.currentTarget.dataset.text });
  },

  openSettings() {
    wx.navigateTo({ url: '/pages/ai-settings/index' });
  },

  goLocations() {
    wx.switchTab({ url: '/pages/locations/index' });
  },

  recognize() {
    if (this.data.recognizing) return;
    const text = String(this.data.text || '').trim();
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
    if (!text) {
      wx.showToast({ title: '请输入要记录的内容', icon: 'none' });
      return;
    }
    if (text.length > 1000) {
      wx.showToast({ title: '最多输入 1000 个字符', icon: 'none' });
      return;
    }

    this.setData({ recognizing: true });
    const request = recognizeAiText(text);
    (this as any)._recognitionRequest = request;
    request.promise
      .then((response) => {
        const status = getAiConfigStatus();
        const draft = resolveAiResponse(
          response,
          text,
          status.config.providerPresetId,
          status.config.model
        );
        saveAiDraft(draft);
        wx.navigateTo({ url: '/pages/ai-confirm/index' });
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
    const request = (this as any)._recognitionRequest;
    if (request && request.abort) request.abort();
    this.setData({ recognizing: false });
  },

  manualAdd() {
    wx.navigateTo({ url: '/pages/item-form/index?mode=add' });
  },

  onUnload() {
    if (this.data.recognizing) this.cancelRecognition();
  }
});

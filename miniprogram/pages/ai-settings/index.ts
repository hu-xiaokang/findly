import type { AiModelConfig } from '../../types/ai';
import {
  AI_PROVIDER_PRESETS,
  clearAiSecret,
  getAiConfigStatus,
  getAiSecretForRequest,
  markAiConfigVerified,
  saveAiConfig
} from '../../services/ai-config';
import { verifyAiSettings } from '../../services/ai-client';

const MODE_VALUES = ['json_schema', 'json_object', 'prompt_json'];
const MODE_LABELS = ['JSON Schema（推荐）', 'JSON Object', '提示词 JSON'];

Page({
  data: {
    presetNames: AI_PROVIDER_PRESETS.map((item) => item.name),
    presetIndex: 0,
    baseUrl: '',
    customBaseUrl: false,
    model: '',
    modeLabels: MODE_LABELS,
    modeIndex: 0,
    apiKey: '',
    keyPlaceholder: '请输入 API Key',
    hasSecret: false,
    secretLast4: '',
    enabled: false,
    verified: false,
    verifiedAtLabel: '',
    privacyAcceptedAt: 0,
    saving: false,
    validating: false
  },

  onShow() {
    this.loadSettings();
  },

  loadSettings() {
    const status = getAiConfigStatus();
    const config = status.config;
    const presetIndex = Math.max(
      0,
      AI_PROVIDER_PRESETS.findIndex((item) => item.id === config.providerPresetId)
    );
    this.setData({
      presetIndex,
      baseUrl: config.baseUrl,
      customBaseUrl: AI_PROVIDER_PRESETS[presetIndex].customBaseUrl,
      model: config.model,
      modeIndex: Math.max(0, MODE_VALUES.indexOf(config.structuredOutputMode)),
      apiKey: '',
      keyPlaceholder: status.hasSecret
        ? `已配置 ····${status.secretLast4}`
        : '请输入 API Key',
      hasSecret: status.hasSecret,
      secretLast4: status.secretLast4,
      enabled: config.enabled,
      verified: status.verified,
      verifiedAtLabel: config.verifiedAt
        ? new Date(config.verifiedAt).toLocaleString()
        : '',
      privacyAcceptedAt: config.privacyAcceptedAt || 0
    });
  },

  onPresetChange(event: any) {
    const index = Number(event.detail.value);
    const preset = AI_PROVIDER_PRESETS[index];
    this.setData({
      presetIndex: index,
      baseUrl: preset.baseUrl,
      customBaseUrl: preset.customBaseUrl,
      modeIndex: MODE_VALUES.indexOf(preset.defaultStructuredOutputMode),
      verified: false
    });
  },

  onBaseUrlInput(event: any) {
    this.setData({ baseUrl: event.detail.value, verified: false });
  },

  onModelInput(event: any) {
    this.setData({ model: event.detail.value, verified: false });
  },

  onModeChange(event: any) {
    this.setData({ modeIndex: Number(event.detail.value), verified: false });
  },

  onApiKeyInput(event: any) {
    this.setData({ apiKey: event.detail.value, verified: false });
  },

  onEnabledChange(event: any) {
    this.setData({ enabled: Boolean(event.detail.value), verified: false });
  },

  buildConfig(privacyAcceptedAt: number): Partial<AiModelConfig> {
    const preset = AI_PROVIDER_PRESETS[Number(this.data.presetIndex)];
    return {
      enabled: Boolean(this.data.enabled),
      protocol: 'openai_chat_completions',
      providerPresetId: preset.id,
      baseUrl: String(this.data.baseUrl || '').trim(),
      model: String(this.data.model || '').trim(),
      structuredOutputMode: MODE_VALUES[Number(this.data.modeIndex)] as any,
      privacyAcceptedAt
    };
  },

  validateFields(): string {
    if (!String(this.data.baseUrl || '').trim().startsWith('https://')) {
      return '服务地址必须使用 HTTPS';
    }
    if (!String(this.data.model || '').trim()) return '请输入模型名称';
    if (!String(this.data.apiKey || '').trim() && !this.data.hasSecret) {
      return '请输入 API Key';
    }
    return '';
  },

  withPrivacyConsent(
    callback: (acceptedAt: number) => void,
    forceEnable = false
  ) {
    if (!forceEnable && !this.data.enabled) {
      callback(Number(this.data.privacyAcceptedAt) || 0);
      return;
    }
    if (this.data.privacyAcceptedAt) {
      callback(Number(this.data.privacyAcceptedAt));
      return;
    }
    wx.showModal({
      title: '启用智能录入',
      content:
        '使用智能录入时，本次输入文本和已有位置路径会直接发送到你配置的模型服务。不会发送位置 ID、物品、照片或备注。API Key 保存在当前设备的小程序数据中，不会进入备份。',
      confirmText: '我已了解',
      success: (result: any) => {
        if (result.confirm) callback(Date.now());
      }
    });
  },

  saveSettings() {
    if (this.data.saving) return;
    const error = this.validateFields();
    if (error && this.data.enabled) {
      wx.showToast({ title: error, icon: 'none' });
      return;
    }
    this.withPrivacyConsent((acceptedAt) => {
      this.setData({ saving: true });
      try {
        saveAiConfig(
          this.buildConfig(acceptedAt),
          String(this.data.apiKey || '').trim() || undefined
        );
        wx.showToast({ title: '设置已保存', icon: 'success' });
        this.loadSettings();
      } catch (saveError: any) {
        wx.showModal({
          title: '保存失败',
          content: saveError.message || '请稍后重试',
          showCancel: false
        });
      }
      this.setData({ saving: false });
    });
  },

  validateSettings() {
    if (this.data.validating) return;
    const error = this.validateFields();
    if (error) {
      wx.showToast({ title: error, icon: 'none' });
      return;
    }
    this.withPrivacyConsent((acceptedAt) => {
      let status;
      let secret;
      try {
        saveAiConfig(
          { ...this.buildConfig(acceptedAt), enabled: true },
          String(this.data.apiKey || '').trim() || undefined
        );
        status = getAiConfigStatus();
        secret = getAiSecretForRequest();
      } catch (saveError: any) {
        wx.showModal({
          title: '无法保存设置',
          content: saveError.message || '请检查设备存储后重试',
          showCancel: false
        });
        return;
      }
      if (!secret) {
        wx.showToast({ title: '请填写 API Key', icon: 'none' });
        return;
      }
      this.setData({ validating: true, enabled: true });
      const handle = verifyAiSettings(status.config, secret.apiKey);
      (this as any)._validationRequest = handle;
      handle.promise
        .then(() => {
          markAiConfigVerified();
          wx.showToast({ title: '验证通过', icon: 'success' });
          this.loadSettings();
        })
        .catch((validationError: any) => {
          if (
            (this as any)._unloading ||
            String(validationError.message || '').includes('已取消')
          ) {
            return;
          }
          wx.showModal({
            title: '验证失败',
            content: validationError.message || '模型设置不可用',
            showCancel: false
          });
        })
        .finally(() => {
          if (!(this as any)._unloading) {
            this.setData({ validating: false });
          }
        });
    }, true);
  },

  clearKey() {
    wx.showModal({
      title: '清除 API Key？',
      content: '清除后智能录入会停止工作，手动录入不受影响。',
      confirmText: '清除',
      confirmColor: '#B74B43',
      success: (result: any) => {
        if (!result.confirm) return;
        clearAiSecret();
        this.loadSettings();
      }
    });
  },

  onUnload() {
    (this as any)._unloading = true;
    const request = (this as any)._validationRequest;
    if (request && request.abort) request.abort();
  }
});

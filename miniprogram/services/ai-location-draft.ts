import type { AiLocationDraft } from '../types/ai-location';
import { AiServiceError } from '../types/ai';

const KEY = 'findly_ai_location_draft_v1';

export function saveAiLocationDraft(draft: AiLocationDraft): void {
  wx.setStorageSync(KEY, draft);
}

export function getAiLocationDraft(): AiLocationDraft | null {
  const value = wx.getStorageSync(KEY);
  if (!value || typeof value !== 'object' || value.schemaVersion !== 1) {
    return null;
  }
  if (Number(value.expiresAt) <= Date.now()) {
    clearAiLocationDraft();
    throw new AiServiceError('DRAFT_EXPIRED', '位置草稿已过期，请重新识别');
  }
  return JSON.parse(JSON.stringify(value));
}

export function clearAiLocationDraft(): void {
  wx.removeStorageSync(KEY);
}

export function cleanupExpiredAiLocationDraft(): void {
  const value = wx.getStorageSync(KEY);
  if (value && Number(value.expiresAt) <= Date.now()) {
    clearAiLocationDraft();
  }
}

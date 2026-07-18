import type { AiDraft } from '../types/ai';
import { AiServiceError } from '../types/ai';

const DRAFT_KEY = 'findly_memory_ai_draft_v1';

export function saveAiDraft(draft: AiDraft): void {
  wx.setStorageSync(DRAFT_KEY, draft);
}

export function getAiDraft(): AiDraft | null {
  const value = wx.getStorageSync(DRAFT_KEY);
  if (!value || typeof value !== 'object' || value.schemaVersion !== 1) return null;
  if (Number(value.expiresAt) <= Date.now()) {
    clearAiDraft();
    throw new AiServiceError('DRAFT_EXPIRED', '识别草稿已过期，请重新识别');
  }
  return JSON.parse(JSON.stringify(value));
}

export function clearAiDraft(): void {
  wx.removeStorageSync(DRAFT_KEY);
}

export function cleanupExpiredAiDraft(): void {
  const value = wx.getStorageSync(DRAFT_KEY);
  if (value && Number(value.expiresAt) <= Date.now()) {
    clearAiDraft();
  }
}

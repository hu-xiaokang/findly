import type { AiLocationModelResponse } from '../types/ai-location';

export const AI_LOCATION_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['p', 'w'],
  properties: {
    p: {
      type: 'array',
      minItems: 1,
      maxItems: 30,
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 10,
        items: { type: 'string', minLength: 1, maxLength: 50 }
      }
    },
    w: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', maxLength: 200 }
    }
  }
};

function isObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Error(`${label}格式不正确`);
  }
  return value.trim();
}

export function validateAiLocationResponse(
  value: unknown
): AiLocationModelResponse {
  if (!isObject(value)) throw new Error('模型响应不是对象');
  const unknown = Object.keys(value).find((key) => key !== 'p' && key !== 'w');
  if (unknown) throw new Error(`模型响应包含未知字段：${unknown}`);
  if (!Array.isArray(value.p) || value.p.length < 1 || value.p.length > 30) {
    throw new Error('位置路径数量必须是 1～30 条');
  }
  if (!Array.isArray(value.w) || value.w.length > 10) {
    throw new Error('警告列表格式不正确');
  }
  const paths = value.p.map((segments: unknown) => {
    if (
      !Array.isArray(segments) ||
      segments.length < 1 ||
      segments.length > 10
    ) {
      throw new Error('位置路径必须是 1～10 层');
    }
    return {
      segments: segments.map((segment) => text(segment, '位置名称', 50))
    };
  });
  return {
    schemaVersion: 1,
    paths,
    warnings: value.w.map((warning) => text(warning, '警告', 200))
  };
}

import type {
  AiModelResponse,
  AiOperationPayload,
  AiOperationType
} from '../types/ai';
import type { ItemCategory, StockLevel } from '../types/index';
import { inferExpiryPrecision, isValidExpiryDate } from './expiry';

const OPERATION_TYPES: AiOperationType[] = [
  'add_item',
  'move_item',
  'update_item',
  'confirm_item',
  'set_stock_level',
  'finish_item',
  'discard_item',
  'reopen_item'
];

// 模型侧使用短字段，解析后再转换成可读的内部结构，显著减少请求和响应 token。
export const AI_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ops', 'warn'],
  properties: {
    ops: {
      type: 'array',
      minItems: 1,
      maxItems: 10,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['t', 'n', 'x', 'c', 'im', 'q', 'l', 'e', 'g', 'r', 's'],
        properties: {
          t: { type: 'string', enum: OPERATION_TYPES },
          n: { type: 'string', minLength: 1, maxLength: 50 },
          x: {
            type: 'array',
            maxItems: 4,
            items: { type: 'string', maxLength: 50 }
          },
          c: { type: 'string', enum: ['general', 'food', 'medicine'] },
          im: { type: 'boolean' },
          q: {
            anyOf: [
              { type: 'null' },
              {
                type: 'object',
                additionalProperties: false,
                required: ['v', 'u'],
                properties: {
                  v: { type: 'integer', minimum: 1, maximum: 99999 },
                  u: {
                    anyOf: [
                      { type: 'null' },
                      { type: 'string', minLength: 1, maxLength: 12 }
                    ]
                  }
                }
              }
            ]
          },
          l: {
            anyOf: [
              { type: 'null' },
              {
                type: 'array',
                minItems: 1,
                maxItems: 10,
                items: { type: 'string', minLength: 1, maxLength: 50 }
              }
            ]
          },
          e: {
            anyOf: [
              { type: 'null' },
              {
                type: 'object',
                additionalProperties: false,
                required: ['v', 'o'],
                properties: {
                  v: {
                    type: 'string',
                    pattern: '^\\d{4}-\\d{2}(-\\d{2})?$'
                  },
                  o: {
                    anyOf: [
                      { type: 'null' },
                      { type: 'string', minLength: 1, maxLength: 100 }
                    ]
                  }
                }
              }
            ]
          },
          g: {
            type: 'array',
            maxItems: 8,
            items: { type: 'string', minLength: 1, maxLength: 12 }
          },
          r: {
            anyOf: [{ type: 'null' }, { type: 'string', maxLength: 500 }]
          },
          s: {
            anyOf: [
              { type: 'null' },
              { type: 'string', enum: ['unknown', 'available', 'low'] }
            ]
          }
        }
      }
    },
    warn: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', maxLength: 200 }
    }
  }
};

function isObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertShape(
  value: Record<string, any>,
  allowed: string[],
  required: string[],
  label: string
): void {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown) throw new Error(`${label}包含未知字段：${unknown}`);
  const missing = required.find(
    (key) => !Object.prototype.hasOwnProperty.call(value, key)
  );
  if (missing) throw new Error(`${label}缺少字段：${missing}`);
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Error(`${label}格式不正确`);
  }
  return value.trim();
}

function texts(
  value: unknown,
  label: string,
  maxItems: number,
  maxLength: number
): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new Error(`${label}格式不正确`);
  }
  return Array.from(
    new Set(value.map((item) => text(item, label, maxLength)))
  );
}

function validateOperation(value: unknown): AiOperationPayload {
  if (!isObject(value)) throw new Error('操作格式不正确');
  assertShape(
    value,
    ['t', 'n', 'x', 'c', 'im', 'q', 'l', 'e', 'g', 'r', 's'],
    ['t', 'n'],
    '操作'
  );
  if (!OPERATION_TYPES.includes(value.t)) throw new Error('操作类型不支持');
  const category: ItemCategory =
    value.c === 'food' || value.c === 'medicine' ? value.c : 'general';
  if (
    value.c !== undefined &&
    value.c !== null &&
    value.c !== 'general' &&
    value.c !== 'food' &&
    value.c !== 'medicine'
  ) {
    throw new Error('物品分类格式不正确');
  }

  let quantity: AiOperationPayload['quantity'] = null;
  if (value.q !== undefined && value.q !== null) {
    if (!isObject(value.q)) throw new Error('数量格式不正确');
    assertShape(value.q, ['v', 'u'], ['v'], '数量');
    if (
      !Number.isInteger(value.q.v) ||
      value.q.v < 1 ||
      value.q.v > 99999
    ) {
      throw new Error('数量必须是 1～99999 的整数');
    }
    quantity = {
      value: value.q.v,
      unit:
        value.q.u === undefined || value.q.u === null
          ? null
          : text(value.q.u, '数量单位', 12)
    };
  }

  let expiry: AiOperationPayload['expiry'] = null;
  if (value.e !== undefined && value.e !== null) {
    if (!isObject(value.e)) throw new Error('日期格式不正确');
    assertShape(value.e, ['v', 'o'], ['v'], '日期');
    const date = text(value.e.v, '日期', 10);
    if (!isValidExpiryDate(date)) throw new Error('日期不合法');
    expiry = {
      value: date,
      precision: inferExpiryPrecision(date),
      originalText:
        value.e.o === undefined || value.e.o === null
          ? null
          : text(value.e.o, '日期原文', 100)
    };
  }

  const stockLevel: StockLevel | null =
    value.s === undefined || value.s === null ? null : value.s;
  if (
    stockLevel !== null &&
    stockLevel !== 'unknown' &&
    stockLevel !== 'available' &&
    stockLevel !== 'low'
  ) {
    throw new Error('余量状态格式不正确');
  }
  if (value.t === 'set_stock_level' && stockLevel === null) {
    throw new Error('更新余量时缺少余量状态');
  }

  return {
    type: value.t,
    item: {
      name: text(value.n, '物品名称', 50),
      qualifiers: texts(value.x, '限定词', 4, 50)
    },
    category,
    important: value.im === true,
    stockLevel,
    quantity,
    location:
      value.l === undefined || value.l === null
        ? null
        : { segments: texts(value.l, '位置名称', 10, 50) },
    expiry,
    tags: texts(value.g, '标签', 8, 12),
    remark:
      value.r === undefined || value.r === null
        ? null
        : typeof value.r === 'string' && value.r.length <= 500
          ? value.r
          : (() => {
              throw new Error('备注格式不正确');
            })()
  };
}

export function parseModelJson(value: string): unknown {
  return JSON.parse(
    String(value || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
  );
}

export function validateAiModelResponse(value: unknown): AiModelResponse {
  if (!isObject(value)) throw new Error('模型响应不是对象');
  assertShape(value, ['ops', 'warn'], ['ops', 'warn'], '模型响应');
  if (!Array.isArray(value.ops) || value.ops.length < 1 || value.ops.length > 10) {
    throw new Error('操作数量必须是 1～10 个');
  }
  const warnings = texts(value.warn, '警告', 10, 200);
  return {
    schemaVersion: 1,
    operations: value.ops.map((operation, index) => ({
      ...validateOperation(operation),
      clientOperationId: `op_${index + 1}`
    })),
    warnings
  };
}

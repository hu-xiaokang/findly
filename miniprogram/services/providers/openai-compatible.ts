import {
  AiServiceError
} from '../../types/ai';
import type {
  AiRequestHandle
} from '../../types/ai';
import type {
  AiProviderAdapter,
  ProviderRequest
} from './types';

function normalizeEndpoint(baseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, '');
  if (!normalized.startsWith('https://')) {
    throw new AiServiceError('DOMAIN_NOT_ALLOWED', '服务地址必须使用 HTTPS');
  }
  return `${normalized}/chat/completions`;
}

function responseFormat(request: ProviderRequest): any {
  const mode = request.config.structuredOutputMode;
  if (mode === 'json_schema') {
    return {
      type: 'json_schema',
      json_schema: {
        name: request.schemaName,
        strict: true,
        schema: request.jsonSchema
      }
    };
  }
  if (mode === 'json_object') return { type: 'json_object' };
  return undefined;
}

function extractContent(data: any): string {
  const content =
    data &&
    data.choices &&
    data.choices[0] &&
    data.choices[0].message &&
    data.choices[0].message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && typeof part.text === 'string')
      .map((part) => part.text)
      .join('');
  }
  throw new AiServiceError('INVALID_MODEL_RESPONSE', '模型没有返回可解析的文本');
}

function httpError(statusCode: number, data: any): AiServiceError {
  const rawProviderMessage =
    data && data.error && typeof data.error.message === 'string'
      ? data.error.message.slice(0, 240)
      : '';
  const providerMessage = rawProviderMessage
    .replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[API Key 已隐藏]')
    .replace(
      /(api[_ -]?key\s*[:=]\s*)\S+/gi,
      '$1[已隐藏]'
    );
  if (statusCode === 401 || statusCode === 403) {
    return new AiServiceError('AUTH_FAILED', 'API Key 无效或没有访问权限');
  }
  if (statusCode === 404) {
    return new AiServiceError('MODEL_NOT_FOUND', '模型或接口地址不存在');
  }
  if (statusCode === 429) {
    return new AiServiceError('RATE_LIMITED', '模型服务请求过于频繁，请稍后重试');
  }
  if (
    statusCode === 400 &&
    /response.?format|json.?schema|structured/i.test(providerMessage)
  ) {
    return new AiServiceError(
      'UNSUPPORTED_STRUCTURED_OUTPUT',
      '当前模型不支持所选结构化输出模式'
    );
  }
  return new AiServiceError(
    'NETWORK_ERROR',
    providerMessage ? `模型服务返回错误：${providerMessage}` : `模型服务返回 ${statusCode}`
  );
}

export const openAiCompatibleAdapter: AiProviderAdapter = {
  request(request: ProviderRequest): AiRequestHandle<string> {
    let task: any = null;
    let settled = false;
    const format = responseFormat(request);
    const body: Record<string, any> = {
      model: request.config.model,
      messages: request.messages
    };
    if (format) body.response_format = format;

    const promise = new Promise<string>((resolve, reject) => {
      let endpoint: string;
      try {
        endpoint = normalizeEndpoint(request.config.baseUrl);
      } catch (error) {
        reject(error);
        return;
      }
      task = wx.request({
        url: endpoint,
        method: 'POST',
        timeout: 30000,
        header: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${request.apiKey}`
        },
        data: body,
        success(result: any) {
          settled = true;
          if (result.statusCode < 200 || result.statusCode >= 300) {
            reject(httpError(result.statusCode, result.data));
            return;
          }
          try {
            resolve(extractContent(result.data));
          } catch (error) {
            reject(error);
          }
        },
        fail(error: any) {
          settled = true;
          const message = String(error && error.errMsg ? error.errMsg : '');
          if (/abort/i.test(message)) {
            reject(new AiServiceError('NETWORK_ERROR', '已取消识别'));
          } else if (/timeout/i.test(message)) {
            reject(new AiServiceError('TIMEOUT', '模型请求超时，请重试'));
          } else if (/domain|url not in domain list/i.test(message)) {
            reject(
              new AiServiceError(
                'DOMAIN_NOT_ALLOWED',
                '服务域名未加入小程序 request 合法域名'
              )
            );
          } else {
            reject(new AiServiceError('NETWORK_ERROR', '无法连接模型服务'));
          }
        }
      });
    });

    return {
      promise,
      abort() {
        if (!settled && task && task.abort) task.abort();
      }
    };
  }
};

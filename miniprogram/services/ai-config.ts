import type {
  AiModelConfig,
  AiProviderPreset,
  AiSecretRecord,
  StructuredOutputMode
} from '../types/ai';

const CONFIG_KEY = 'findly_ai_config_v1';
const SECRET_KEY = 'findly_ai_secret_v1';

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    customBaseUrl: false,
    defaultStructuredOutputMode: 'json_schema'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    customBaseUrl: false,
    defaultStructuredOutputMode: 'json_object'
  },
  {
    id: 'custom',
    name: '自定义兼容服务',
    baseUrl: '',
    customBaseUrl: true,
    defaultStructuredOutputMode: 'json_object'
  }
];

function defaultConfig(): AiModelConfig {
  return {
    version: 1,
    enabled: false,
    protocol: 'openai_chat_completions',
    providerPresetId: 'openai',
    baseUrl: AI_PROVIDER_PRESETS[0].baseUrl,
    model: '',
    structuredOutputMode: 'json_schema',
    updatedAt: 0,
    privacyAcceptedAt: null,
    verifiedAt: null,
    verifiedSignature: '',
    verifiedSecretUpdatedAt: null
  };
}

function isMode(value: unknown): value is StructuredOutputMode {
  return ['json_schema', 'json_object', 'prompt_json'].includes(String(value));
}

function normalizeConfig(value: unknown): AiModelConfig {
  const source: any =
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const preset =
    AI_PROVIDER_PRESETS.find((item) => item.id === source.providerPresetId) ||
    AI_PROVIDER_PRESETS[0];
  return {
    version: 1,
    enabled: Boolean(source.enabled),
    protocol: 'openai_chat_completions',
    providerPresetId: preset.id,
    baseUrl: String(source.baseUrl || preset.baseUrl || '').trim(),
    model: String(source.model || '').trim(),
    structuredOutputMode: isMode(source.structuredOutputMode)
      ? source.structuredOutputMode
      : preset.defaultStructuredOutputMode,
    updatedAt: Number(source.updatedAt) || 0,
    privacyAcceptedAt: Number(source.privacyAcceptedAt) || null,
    verifiedAt: Number(source.verifiedAt) || null,
    verifiedSignature: String(source.verifiedSignature || ''),
    verifiedSecretUpdatedAt: Number(source.verifiedSecretUpdatedAt) || null
  };
}

function normalizeSecret(value: unknown): AiSecretRecord | null {
  const source: any =
    value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!source || typeof source.apiKey !== 'string' || !source.apiKey.trim()) {
    return null;
  }
  return {
    apiKey: source.apiKey.trim(),
    updatedAt: Number(source.updatedAt) || Date.now()
  };
}

export function aiConfigSignature(config: AiModelConfig): string {
  return [
    config.protocol,
    config.providerPresetId,
    config.baseUrl.replace(/\/+$/, ''),
    config.model,
    config.structuredOutputMode
  ].join('|');
}

export function getAiConfig(): AiModelConfig {
  return normalizeConfig(wx.getStorageSync(CONFIG_KEY) || defaultConfig());
}

export function getAiSecretForRequest(): AiSecretRecord | null {
  return normalizeSecret(wx.getStorageSync(SECRET_KEY));
}

export function getAiConfigStatus(): {
  config: AiModelConfig;
  hasSecret: boolean;
  secretLast4: string;
  verified: boolean;
} {
  const config = getAiConfig();
  const secret = getAiSecretForRequest();
  const verified = Boolean(
    config.enabled &&
      config.model &&
      config.baseUrl &&
      secret &&
      config.verifiedAt &&
      config.verifiedSignature === aiConfigSignature(config) &&
      config.verifiedSecretUpdatedAt === secret.updatedAt
  );
  return {
    config,
    hasSecret: Boolean(secret),
    secretLast4: secret ? secret.apiKey.slice(-4) : '',
    verified
  };
}

export function saveAiConfig(
  input: Partial<AiModelConfig>,
  newApiKey?: string
): AiModelConfig {
  const previous = getAiConfig();
  const previousSecret = getAiSecretForRequest();
  let secret = previousSecret;
  if (newApiKey && newApiKey.trim()) {
    secret = { apiKey: newApiKey.trim(), updatedAt: Date.now() };
    wx.setStorageSync(SECRET_KEY, secret);
  }

  const next = normalizeConfig({
    ...previous,
    ...input,
    updatedAt: Date.now()
  });
  const configChanged = aiConfigSignature(previous) !== aiConfigSignature(next);
  const secretChanged =
    Boolean(secret) && (!previousSecret || secret!.updatedAt !== previousSecret.updatedAt);
  if (configChanged || secretChanged || !next.enabled) {
    next.verifiedAt = null;
    next.verifiedSignature = '';
    next.verifiedSecretUpdatedAt = null;
  }
  wx.setStorageSync(CONFIG_KEY, next);
  return next;
}

export function markAiConfigVerified(): AiModelConfig {
  const config = getAiConfig();
  const secret = getAiSecretForRequest();
  if (!secret) throw new Error('请先填写 API Key');
  config.verifiedAt = Date.now();
  config.verifiedSignature = aiConfigSignature(config);
  config.verifiedSecretUpdatedAt = secret.updatedAt;
  config.updatedAt = Date.now();
  wx.setStorageSync(CONFIG_KEY, config);
  return config;
}

export function clearAiSecret(): void {
  wx.removeStorageSync(SECRET_KEY);
  const config = getAiConfig();
  config.verifiedAt = null;
  config.verifiedSignature = '';
  config.verifiedSecretUpdatedAt = null;
  config.updatedAt = Date.now();
  wx.setStorageSync(CONFIG_KEY, config);
}

export function disableAi(): void {
  saveAiConfig({ enabled: false });
}

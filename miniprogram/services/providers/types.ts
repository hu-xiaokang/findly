import type {
  AiModelConfig,
  AiRequestHandle
} from '../../types/ai';

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ProviderRequest {
  config: AiModelConfig;
  apiKey: string;
  messages: ProviderMessage[];
  schemaName: string;
  jsonSchema: Record<string, any>;
}

export interface AiProviderAdapter {
  request(request: ProviderRequest): AiRequestHandle<string>;
}

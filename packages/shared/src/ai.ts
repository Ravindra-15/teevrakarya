import type { AiProviderName } from './intake';

/**
 * The one AI adapter interface. Implementations (Ollama, Groq, Gemini) live in the API package
 * and run only inside background jobs. Callers never trust the reply: it is parsed and
 * validated with Zod (see `parseAiDrafts`).
 */
export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiJsonRequest {
  messages: AiMessage[];
  /** JSON Schema for providers that can enforce it (Ollama); others get it in the prompt. */
  jsonSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface AiAdapter {
  readonly provider: Exclude<AiProviderName, 'none'>;
  readonly model: string;
  /** Returns the raw reply text, which should be JSON. Throws AiUnavailableError on 429/5xx. */
  completeJson(request: AiJsonRequest): Promise<string>;
}

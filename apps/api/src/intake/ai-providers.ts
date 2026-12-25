import type { AiAdapter, AiJsonRequest, AiMessage } from '@teevrakarya/shared';
import type { AiEnv } from '../config/intake-env';

/** The provider is busy, rate-limited (free tier) or unreachable: try again later. */
export class AiUnavailableError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

/** Wrong key, unknown model or a rejected request: retrying will not help. */
export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiConfigError';
  }
}

export const DEFAULT_MODELS = {
  ollama: 'llama3.2',
  // Groq retired llama-3.3-70b-versatile; gpt-oss-120b is on the free tier with JSON mode.
  groq: 'openai/gpt-oss-120b',
  gemini: 'gemini-2.5-flash',
} as const;

type FetchLike = typeof fetch;

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'network error';
    throw new AiUnavailableError(`AI request failed (${reason})`);
  }
  if (response.status === 429 || response.status >= 500) {
    const retryAfter = Number(response.headers.get('retry-after'));
    throw new AiUnavailableError(
      `AI provider answered ${response.status}`,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }
  if (!response.ok) {
    // The provider's own error text helps fix a wrong key or model name; it holds no user data.
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new AiConfigError(`AI provider answered ${response.status}: ${detail}`);
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

const systemText = (messages: AiMessage[]) =>
  messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n');

/** Ollama on your own machine (free, private). Structured output follows the JSON Schema. */
export function createOllamaAdapter(options: {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
}): AiAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    provider: 'ollama',
    model: options.model,
    async completeJson(request: AiJsonRequest) {
      const data = await postJson(
        fetchImpl,
        new URL('/api/chat', options.baseUrl).toString(),
        {
          model: options.model,
          messages: request.messages,
          stream: false,
          format: request.jsonSchema ?? 'json',
          options: {
            temperature: request.temperature ?? 0.2,
            num_predict: request.maxOutputTokens ?? 2_048,
          },
        },
        {},
        options.timeoutMs,
      );
      const content = (data as { message?: { content?: unknown } } | null)?.message?.content;
      return typeof content === 'string' ? content : '';
    },
  };
}

/** Groq's free tier (OpenAI-compatible API) in JSON mode. */
export function createGroqAdapter(options: {
  apiKey: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
}): AiAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    provider: 'groq',
    model: options.model,
    async completeJson(request: AiJsonRequest) {
      const data = await postJson(
        fetchImpl,
        'https://api.groq.com/openai/v1/chat/completions',
        {
          model: options.model,
          messages: request.messages,
          temperature: request.temperature ?? 0.2,
          max_completion_tokens: request.maxOutputTokens ?? 2_048,
          response_format: { type: 'json_object' },
          // Reasoning models spend completion tokens on thinking first. These are short JSON
          // tasks, so keep the thinking light: it leaves room for the answer and the free quota.
          ...(options.model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        },
        { authorization: `Bearer ${options.apiKey}` },
        options.timeoutMs,
      );
      const content = (data as { choices?: { message?: { content?: unknown } }[] } | null)
        ?.choices?.[0]?.message?.content;
      return typeof content === 'string' ? content : '';
    },
  };
}

/** Google Gemini's free tier. The key goes in a header, never in the URL (URLs end up in logs). */
export function createGeminiAdapter(options: {
  apiKey: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
}): AiAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    provider: 'gemini',
    model: options.model,
    async completeJson(request: AiJsonRequest) {
      const system = systemText(request.messages);
      const data = await postJson(
        fetchImpl,
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(options.model)}:generateContent`,
        {
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: request.messages
            .filter((message) => message.role !== 'system')
            .map((message) => ({
              role: message.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: message.content }],
            })),
          generationConfig: {
            temperature: request.temperature ?? 0.2,
            maxOutputTokens: request.maxOutputTokens ?? 2_048,
            responseMimeType: 'application/json',
          },
        },
        { 'x-goog-api-key': options.apiKey },
        options.timeoutMs,
      );
      const parts = (
        data as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] } | null
      )?.candidates?.[0]?.content?.parts;
      return (parts ?? []).map((part) => (typeof part.text === 'string' ? part.text : '')).join('');
    },
  };
}

/** The configured provider, or null when AI is off (AI_PROVIDER=none). */
export function createAiAdapter(
  env: Pick<
    AiEnv,
    'AI_PROVIDER' | 'AI_MODEL' | 'OLLAMA_URL' | 'GROQ_API_KEY' | 'GEMINI_API_KEY' | 'AI_TIMEOUT_MS'
  >,
  fetchImpl?: FetchLike,
): AiAdapter | null {
  const timeoutMs = env.AI_TIMEOUT_MS;
  switch (env.AI_PROVIDER) {
    case 'none':
      return null;
    case 'ollama':
      return createOllamaAdapter({
        baseUrl: env.OLLAMA_URL,
        model: env.AI_MODEL ?? DEFAULT_MODELS.ollama,
        timeoutMs,
        fetchImpl,
      });
    case 'groq':
      if (!env.GROQ_API_KEY) throw new Error('AI_PROVIDER=groq needs GROQ_API_KEY');
      return createGroqAdapter({
        apiKey: env.GROQ_API_KEY,
        model: env.AI_MODEL ?? DEFAULT_MODELS.groq,
        timeoutMs,
        fetchImpl,
      });
    case 'gemini':
      if (!env.GEMINI_API_KEY) throw new Error('AI_PROVIDER=gemini needs GEMINI_API_KEY');
      return createGeminiAdapter({
        apiKey: env.GEMINI_API_KEY,
        model: env.AI_MODEL ?? DEFAULT_MODELS.gemini,
        timeoutMs,
        fetchImpl,
      });
  }
}

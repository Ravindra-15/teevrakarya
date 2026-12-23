import { z } from 'zod';

/**
 * Embeddings and vector search for AI matching and the assistant (Phase 6).
 * local: Transformers.js all-MiniLM-L6-v2 in the worker (free, downloaded once, ~23 MB)
 * hashing: a small word-hashing embedder (no download, lower quality; tests and tiny servers)
 * off: no embeddings (no suggestions; the assistant falls back to word search)
 */
export const EMBEDDING_MODES = ['local', 'hashing', 'off'] as const;
export type EmbeddingMode = (typeof EMBEDDING_MODES)[number];

export const embeddingsEnvShape = {
  EMBEDDINGS: z.enum(EMBEDDING_MODES).default('local'),
  /** memory: cosine similarity inside the app (fine for a project's requests); atlas: $vectorSearch. */
  VECTOR_SEARCH: z.enum(['memory', 'atlas']).default('memory'),
};

export const workerEmbeddingsEnvShape = {
  ...embeddingsEnvShape,
  /** Where the embedding model is cached after its first download. */
  MODELS_DIR: z.string().default('.data/models'),
  /** Override the confidence cutoff for suggested links (0–1). */
  AI_SUGGEST_THRESHOLD: z.coerce.number().min(0).max(1).optional(),
};

export interface EmbeddingsEnv {
  EMBEDDINGS: EmbeddingMode;
  VECTOR_SEARCH: 'memory' | 'atlas';
}

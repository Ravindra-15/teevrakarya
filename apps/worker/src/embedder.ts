import path from 'node:path';
import type { Embedder } from '@teevrakarya/api/assistant';
import type { Logger } from 'pino';

/** Sentence embeddings that run on this machine: free, private, about 23 MB, downloaded once. */
export const LOCAL_MODEL = 'Xenova/all-MiniLM-L6-v2';
const BATCH_SIZE = 8;
/** About 256 tokens: the length all-MiniLM-L6-v2 reads in sentence-transformers. */
const MAX_CHARS = 1_000;

type Extractor = ((
  texts: string[],
  options: { pooling: 'mean'; normalize: boolean },
) => Promise<{ tolist(): unknown }>) & { dispose?: () => Promise<void> };

export interface LocalEmbedder extends Embedder {
  close(): Promise<void>;
}

/**
 * Transformers.js (ONNX Runtime) with all-MiniLM-L6-v2, quantised. The library loads only when
 * the first text needs embedding, and one batch runs at a time to keep memory predictable.
 */
export function createTransformersEmbedder(options: {
  cacheDir: string;
  logger: Logger;
}): LocalEmbedder {
  let extractor: Promise<Extractor> | null = null;
  let line: Promise<unknown> = Promise.resolve();

  const load = async (): Promise<Extractor> => {
    const transformers = await import('@huggingface/transformers');
    transformers.env.cacheDir = path.resolve(options.cacheDir);
    options.logger.info(`Loading the embedding model ${LOCAL_MODEL}`);
    const pipe = await transformers.pipeline('feature-extraction', LOCAL_MODEL, { dtype: 'q8' });
    return pipe;
  };

  return {
    model: `${LOCAL_MODEL}@q8`,
    dims: 384,
    // Sentence similarity: related work scores around 0.5–0.7, unrelated below 0.2.
    suggestThreshold: 0.5,
    // The same request in other words scores about 0.65–0.85 ("Cart empties after refresh" vs
    // "Items disappear from the cart when the page is reloaded": 0.69).
    duplicateThreshold: 0.65,
    embed(texts) {
      const run = line.then(async () => {
        extractor ??= load().catch((error: unknown) => {
          extractor = null;
          throw error;
        });
        const pipe = await extractor;
        // Small batches keep memory flat: padding makes every text as long as the longest one.
        const vectors: number[][] = [];
        for (let index = 0; index < texts.length; index += BATCH_SIZE) {
          const batch = texts
            .slice(index, index + BATCH_SIZE)
            .map((text) => text.slice(0, MAX_CHARS));
          const output = await pipe(batch, { pooling: 'mean', normalize: true });
          vectors.push(...(output.tolist() as number[][]));
        }
        return vectors;
      });
      line = run.catch(() => undefined);
      return run;
    },
    async close() {
      const pipe = await extractor?.catch(() => null);
      extractor = null;
      await pipe?.dispose?.();
    },
  };
}

import { createHash } from 'node:crypto';

/**
 * Turns text into vectors for similarity search. The worker uses Transformers.js
 * (all-MiniLM-L6-v2, free, runs locally); tests and tiny servers use the hashing embedder below.
 * Vectors from different models are never compared: each document records its model.
 */
export interface Embedder {
  /** Stored with every vector, so a model change means re-embedding, never mixing. */
  readonly model: string;
  readonly dims: number;
  /** Cosine similarity a commit needs to be suggested for a request with this model. */
  readonly suggestThreshold: number;
  /** Cosine similarity a feedback draft needs to be flagged as a likely duplicate of a request. */
  readonly duplicateThreshold: number;
  embed(texts: string[]): Promise<number[][]>;
}

const STOPWORDS = new Set(
  (
    'a an and are as at be but by can could do does for from has have i if in into is it its me my ' +
    'no not of on or our please should so that the their them then there these this to too us was ' +
    'we were what when where which while will with would you your fix fixed make change update ' +
    'add added need needs want also just very some any all get src lib app index ts tsx js jsx'
  ).split(' '),
);

function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Words for the hashing embedder: lower case, camelCase and paths split, common words dropped. */
export function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
    .map(stem);
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function normalise(vector: number[]): number[] {
  const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return length === 0 ? vector : vector.map((value) => value / length);
}

/** Word counts hashed into a fixed-size vector: shared words make texts similar. */
export function createHashingEmbedder(dims = 384): Embedder {
  return {
    model: `hashing-${dims}-v1`,
    dims,
    suggestThreshold: 0.45,
    // Shared words only, so it stays strict: titles are already compared word by word.
    duplicateThreshold: 0.6,
    embed: (texts) =>
      Promise.resolve(
        texts.map((text) => {
          const vector = new Array<number>(dims).fill(0);
          for (const word of wordsOf(text)) {
            const index = fnv1a(word) % dims;
            vector[index] = (vector[index] ?? 0) + 1;
          }
          return normalise(vector);
        }),
      ),
  };
}

/** Both vectors are unit length, so the dot product is the cosine similarity. */
export function cosine(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) sum += (a[index] ?? 0) * (b[index] ?? 0);
  return sum;
}

/** What a request "means": its title, details and done-when checks. */
export function requestEmbeddingText(request: {
  title: string;
  description: string;
  doneWhen: string[];
}): string {
  return [request.title, request.description.slice(0, 1_500), ...request.doneWhen]
    .filter(Boolean)
    .join('\n');
}

/** What a commit "means": its message, plus the words in the paths it touched. */
export function commitEmbeddingText(commit: { message: string; files: string[] }): string {
  const paths = commit.files
    .slice(0, 20)
    .map((file) => file.replace(/\.[a-z0-9]+$/i, '').replace(/[/_.-]+/g, ' '))
    .join(' ');
  return [commit.message.slice(0, 1_000), paths].filter(Boolean).join('\n');
}

/** Detects unchanged text so a document is not embedded twice with the same model. */
export const embeddingHash = (model: string, text: string) =>
  createHash('sha256').update(`${model}\n${text}`).digest('hex');

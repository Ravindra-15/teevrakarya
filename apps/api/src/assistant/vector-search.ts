import type { RequestStatus } from '@teevrakarya/shared';
import type { PipelineStage, Types } from 'mongoose';
import { WorkRequest } from '../models/request.model';
import { cosine } from './embedder';

export interface VectorHit {
  id: string;
  score: number;
}

export interface NearestRequestsInput {
  projectId: Types.ObjectId;
  vector: number[];
  model: string;
  limit: number;
  /** Clients never get internal tasks back, not even as search hits. */
  includeInternal: boolean;
  statuses?: RequestStatus[];
}

/**
 * Finds the requests closest to a vector, inside one project only.
 * memory: cosine similarity in the app (a project's requests fit easily);
 * atlas: MongoDB Atlas Vector Search ($vectorSearch) with the index in docs/atlas-vector-search.md.
 */
export interface VectorSearch {
  readonly driver: 'memory' | 'atlas';
  nearestRequests(input: NearestRequestsInput): Promise<VectorHit[]>;
}

export function createMemoryVectorSearch(): VectorSearch {
  return {
    driver: 'memory',
    async nearestRequests(input) {
      const candidates = await WorkRequest.find({
        projectId: input.projectId,
        archivedAt: null,
        embeddingModel: input.model,
        ...(input.includeInternal ? {} : { internal: false }),
        ...(input.statuses ? { status: { $in: input.statuses } } : {}),
      })
        .select('+embedding')
        .limit(5_000)
        .lean();
      return candidates
        .filter((candidate) => Array.isArray(candidate.embedding))
        .map((candidate) => ({
          id: candidate._id.toString(),
          score: cosine(input.vector, candidate.embedding ?? []),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, input.limit);
    },
  };
}

export const ATLAS_REQUEST_INDEX = 'request_embeddings';

/** The aggregation Atlas runs. Exported so its shape (and its project filter) is tested. */
export function atlasRequestPipeline(input: NearestRequestsInput): PipelineStage[] {
  return [
    {
      $vectorSearch: {
        index: ATLAS_REQUEST_INDEX,
        path: 'embedding',
        queryVector: input.vector,
        numCandidates: Math.max(100, input.limit * 20),
        limit: input.limit * 3,
        filter: {
          projectId: input.projectId,
          embeddingModel: input.model,
          ...(input.includeInternal ? {} : { internal: false }),
          ...(input.statuses ? { status: { $in: input.statuses } } : {}),
        },
      },
    },
    { $match: { archivedAt: null } },
    { $limit: input.limit },
    { $project: { _id: 1, score: { $meta: 'vectorSearchScore' } } },
  ];
}

export function createAtlasVectorSearch(): VectorSearch {
  return {
    driver: 'atlas',
    async nearestRequests(input) {
      const rows = await WorkRequest.aggregate<{ _id: Types.ObjectId; score: number }>(
        atlasRequestPipeline(input),
      );
      // Atlas reports cosine scores as (1 + cosine) / 2; turn them back into cosine.
      return rows.map((row) => ({ id: row._id.toString(), score: row.score * 2 - 1 }));
    },
  };
}

export function createVectorSearch(driver: 'memory' | 'atlas'): VectorSearch {
  return driver === 'atlas' ? createAtlasVectorSearch() : createMemoryVectorSearch();
}

# Atlas Vector Search (optional)

Teevrakarya finds similar requests for three things: AI-suggested links for commits that mention no `TK-n` key, likely duplicates in feedback, and the assistant's search. By default (`VECTOR_SEARCH=memory`) the worker loads a project's request vectors and compares them itself. A project's requests fit in memory easily, so this is fine for small agencies and needs no setup.

With many requests per project, let MongoDB do the search instead, using Atlas Vector Search. It is available on the free M0 cluster (up to three search indexes).

## 1. Create the index

In Atlas, open your cluster and go to **Atlas Search** → **Create Search Index** → **Atlas Vector Search** → **JSON Editor**:

- **Database:** the one in your `MONGODB_URI` (for example `teevrakarya`)
- **Collection:** `requests`
- **Index name:** `request_embeddings` (the code uses this exact name)

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": 384, "similarity": "cosine" },
    { "type": "filter", "path": "projectId" },
    { "type": "filter", "path": "embeddingModel" },
    { "type": "filter", "path": "internal" },
    { "type": "filter", "path": "status" }
  ]
}
```

Wait until the index status is **Active**.

## 2. Turn it on

Set `VECTOR_SEARCH=atlas` for the worker (on Render, the combined service) and restart it.

## How it stays safe

- Every search is filtered by `projectId` inside `$vectorSearch`, so one project's requests can never come back for another.
- Every search is also filtered by `embeddingModel`. Vectors from different models (the local model and the hashing fallback both have 384 dimensions) are never compared. After a model change, the `ai.backfill` job re-embeds requests when the worker starts.
- Searches made for a client also filter `internal: false`, so internal tasks never come back, not even as hits. Archived requests are removed right after the search.
- Atlas reports cosine scores as `(1 + cosine) / 2`. The code converts them back, so the same cutoffs work for both drivers.

The pipeline is built in [apps/api/src/assistant/vector-search.ts](../apps/api/src/assistant/vector-search.ts), and a test checks its filters.

The local database started by `npm run db` has no `$vectorSearch`, so keep `VECTOR_SEARCH=memory` locally.

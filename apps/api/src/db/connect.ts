import mongoose, { type ClientSession } from 'mongoose';
import type { Logger } from 'pino';

// Filters with fields that are not in the schema are dropped instead of matching everything.
mongoose.set('strictQuery', true);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function connectDb(uri: string, logger: Logger, attempts = 20): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5_000 });
      logger.info('Connected to MongoDB');
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      const delay = Math.min(1_000 * attempt, 5_000);
      logger.warn(
        `MongoDB is not reachable yet (attempt ${attempt}). Retrying in ${delay / 1000}s...`,
      );
      await sleep(delay);
    }
  }
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

/** Builds every index before the server takes traffic (unique emails, TTLs, ...). */
export async function ensureIndexes(): Promise<void> {
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export function isDbConnected(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

/**
 * Runs several writes as one unit: either all of them happen or none do
 * (for example: a new user, their workspace and their owner membership).
 */
export async function withTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result as T;
  } finally {
    await session.endSession();
  }
}

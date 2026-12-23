import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

/** Reuse an installed mongod when there is one; otherwise a binary is downloaded once (free). */
function installedMongod(): string | undefined {
  if (process.env.MONGOMS_SYSTEM_BINARY) return process.env.MONGOMS_SYSTEM_BINARY;
  if (process.platform !== 'win32') return undefined;
  const base = 'C:\\Program Files\\MongoDB\\Server';
  if (!existsSync(base)) return undefined;
  for (const version of readdirSync(base).sort((a, b) =>
    b.localeCompare(a, undefined, { numeric: true }),
  )) {
    const candidate = path.join(base, version, 'bin', 'mongod.exe');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** One throwaway replica set (transactions need one) for the whole test run. */
export default async function setup(project: TestProject) {
  const systemBinary = installedMongod();
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    ...(systemBinary ? { binary: { systemBinary } } : {}),
  });
  project.provide('mongoUri', replSet.getUri());
  return async () => {
    await replSet.stop();
  };
}

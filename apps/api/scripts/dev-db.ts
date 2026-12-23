/**
 * Starts a project-local MongoDB for development: a single-node replica set (so transactions
 * work, like on Atlas), data in .data/mongo, on port 27018 by default.
 * It uses your installed mongod if it finds one, otherwise downloads one (free) once.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { loadDotEnv } from '../src/config/load-dotenv';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
loadDotEnv(repoRoot);

const port = Number(process.env.LOCAL_MONGO_PORT ?? 27018);
const dataDir = path.join(repoRoot, '.data');
const dbPath = path.join(dataDir, 'mongo');
const logPath = path.join(dataDir, 'mongod.log');
const adminUri = `mongodb://127.0.0.1:${port}/admin?directConnection=true`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function findInstalledMongod(): string | null {
  const fromEnv = process.env.MONGOD_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  if (process.platform === 'win32') {
    const base = 'C:\\Program Files\\MongoDB\\Server';
    if (existsSync(base)) {
      const versions = readdirSync(base).sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true }),
      );
      for (const version of versions) {
        const candidate = path.join(base, version, 'bin', 'mongod.exe');
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  const executable = process.platform === 'win32' ? 'mongod.exe' : 'mongod';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, executable);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function resolveMongod(): Promise<string> {
  const installed = findInstalledMongod();
  if (installed) return installed;
  console.log('No mongod found; downloading a MongoDB binary (one time)...');
  const { MongoBinary } = await import('mongodb-memory-server-core');
  return MongoBinary.getPath();
}

async function withAdmin<T>(work: (admin: mongoose.mongo.Admin) => Promise<T>): Promise<T> {
  const connection = await mongoose
    .createConnection(adminUri, { serverSelectionTimeoutMS: 1_500 })
    .asPromise();
  try {
    const db = connection.db;
    if (!db) throw new Error('No database handle');
    return await work(db.admin());
  } finally {
    await connection.close();
  }
}

async function isRunning(): Promise<boolean> {
  try {
    await withAdmin((admin) => admin.ping());
    return true;
  } catch {
    return false;
  }
}

async function ensureReplicaSet(): Promise<void> {
  await withAdmin(async (admin) => {
    try {
      await admin.command({ replSetGetStatus: 1 });
    } catch (error) {
      // 94 = NotYetInitialized: first start, so create the replica set.
      if ((error as { code?: number }).code !== 94) throw error;
      await admin.command({
        replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] },
      });
    }
    for (let i = 0; i < 60; i += 1) {
      const hello = await admin.command({ hello: 1 });
      if (hello.isWritablePrimary) return;
      await sleep(500);
    }
    throw new Error('The replica set did not become ready in time.');
  });
}

function ready(): void {
  console.log(
    `MongoDB ready: mongodb://127.0.0.1:${port}/teevrakarya?replicaSet=rs0 (data in .data/mongo)`,
  );
}

if (await isRunning()) {
  await ensureReplicaSet();
  ready();
  console.log('It was already running. Leave this window open or press Ctrl+C.');
  setInterval(() => undefined, 1 << 30);
} else {
  mkdirSync(dbPath, { recursive: true });
  const mongod = await resolveMongod();
  const child = spawn(
    mongod,
    [
      '--dbpath',
      dbPath,
      '--port',
      String(port),
      '--bind_ip',
      '127.0.0.1',
      '--replSet',
      'rs0',
      '--logpath',
      logPath,
      '--logappend',
    ],
    { stdio: 'inherit' },
  );
  child.on('exit', (code) => {
    console.error(`mongod stopped (exit code ${code ?? 'unknown'}). Details: ${logPath}`);
    process.exit(code ?? 1);
  });

  let up = false;
  for (let i = 0; i < 60 && !up; i += 1) {
    await sleep(500);
    up = await isRunning();
  }
  if (!up) {
    console.error(`mongod did not start. Check ${logPath}`);
    child.kill();
    process.exit(1);
  }
  await ensureReplicaSet();
  ready();

  const stop = () => {
    child.kill('SIGINT');
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

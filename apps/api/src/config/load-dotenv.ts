import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

/**
 * Loads the nearest .env file (walking up from the current folder) into process.env.
 * Variables already set in the environment win, so hosting dashboards override the file.
 * In production there is usually no file and nothing happens.
 */
export function loadDotEnv(startDir: string = process.cwd()): string | null {
  let dir = startDir;
  for (let depth = 0; depth < 5; depth += 1) {
    const file = path.join(dir, '.env');
    if (existsSync(file)) {
      const parsed = parseEnv(readFileSync(file, 'utf8')) as Record<string, string>;
      for (const [key, value] of Object.entries(parsed)) {
        if (process.env[key] === undefined) process.env[key] = value;
      }
      return file;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

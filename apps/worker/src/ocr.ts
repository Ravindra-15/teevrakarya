import { createRequire } from 'node:module';
import path from 'node:path';
import type { TextReader } from '@teevrakarya/api/intake';
import type { Logger } from 'pino';
import { createWorker, type Worker } from 'tesseract.js';

const require = createRequire(import.meta.url);

/** English data shipped in node_modules by @tesseract.js-data/eng: OCR never downloads anything. */
export function englishLanguagePath(): string {
  const packageJson = require.resolve('@tesseract.js-data/eng/package.json');
  return path.join(path.dirname(packageJson), '4.0.0_best_int');
}

export interface OcrReader extends TextReader {
  close(): Promise<void>;
}

/** Tesseract's LSTM engine, which matches the "best_int" language data. */
const LSTM_ONLY = 1;

/**
 * Screenshot text recognition with Tesseract.js, all on this machine (free, nothing leaves it).
 * One engine per process, reading one image at a time to keep memory predictable on small
 * servers. A stuck read is stopped after the timeout and the engine is restarted.
 */
export function createTesseractReader(logger: Logger, timeoutMs = 60_000): OcrReader {
  let engine: Promise<Worker> | null = null;
  let line: Promise<unknown> = Promise.resolve();

  const start = (): Promise<Worker> => {
    engine ??= createWorker('eng', LSTM_ONLY, {
      langPath: englishLanguagePath(),
      gzip: true,
      cacheMethod: 'none',
      errorHandler: (error: unknown) => logger.warn({ err: error }, 'OCR engine error'),
    })
      .then(async (worker) => {
        // Screenshots carry no print resolution; tell Tesseract what to assume.
        await worker.setParameters({ user_defined_dpi: '300' });
        return worker;
      })
      .catch((error: unknown) => {
        engine = null;
        throw error;
      });
    return engine;
  };

  const stop = async () => {
    const current = engine;
    engine = null;
    const worker = await current?.catch(() => null);
    await worker?.terminate().catch(() => undefined);
  };

  async function recognise(image: Buffer): Promise<string> {
    const worker = await start();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('OCR timed out')), timeoutMs);
    });
    try {
      const result = await Promise.race([worker.recognize(image), timeout]);
      return result.data.text ?? '';
    } catch (error) {
      await stop();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    read(image) {
      const run = line.then(() => recognise(image));
      line = run.catch(() => undefined);
      return run;
    },
    close: stop,
  };
}

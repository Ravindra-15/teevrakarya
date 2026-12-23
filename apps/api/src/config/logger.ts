import { pino, type Logger } from 'pino';

export type { Logger };

interface LoggerSettings {
  NODE_ENV: 'development' | 'test' | 'production';
  LOG_LEVEL: string;
}

/** Secrets never reach the logs: auth headers, cookies, passwords and tokens are redacted. */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.pendingToken',
  '*.credential',
];

export function createLogger(settings: LoggerSettings, service = 'api'): Logger {
  const isDev = settings.NODE_ENV === 'development';
  return pino({
    level: settings.NODE_ENV === 'test' ? 'silent' : settings.LOG_LEVEL,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(isDev
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:HH:MM:ss',
              ignore: 'pid,hostname,service',
            },
          },
        }
      : {}),
  });
}

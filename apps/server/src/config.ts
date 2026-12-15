import path from 'node:path';

/** Bootstrap-only environment (spec 9). Everything else lives in Settings. */
export interface BootConfig {
  mongoUrl: string;
  dataDir: string;
  port: number;
  host: string;
  webDir: string | null;
}

export function loadBootConfig(env: NodeJS.ProcessEnv = process.env): BootConfig {
  return {
    mongoUrl: env.MONGO_URL ?? 'mongodb://127.0.0.1:27017/runbook',
    dataDir: path.resolve(env.DATA_DIR ?? '/data'),
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    webDir: env.WEB_DIR ? path.resolve(env.WEB_DIR) : null,
  };
}

export const VERSION = process.env.RUNBOOK_VERSION ?? '0.1.0';

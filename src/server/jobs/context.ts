import { lineAccounts } from '@schema';
import { db, eq } from 'void/db';
import { env } from 'void/env';
import { LineClient } from '../line/client';

export interface JobLogger {
  info(message: string, ...details: unknown[]): void;
  warn(message: string, ...details: unknown[]): void;
  error(message: string, ...details: unknown[]): void;
}

export interface JobContext {
  env: typeof env;
  now: Date;
  lineClients: ReadonlyMap<string, LineClient>;
  defaultLineClient: LineClient;
  workerUrl: string | undefined;
  logger: JobLogger;
  sleep(ms: number): Promise<void>;
}

export type JobFunction = (ctx: JobContext) => Promise<unknown>;

export interface CreateJobContextOptions {
  now?: Date;
  logger?: JobLogger;
  sleep?: (ms: number) => Promise<void>;
}

export const consoleJobLogger: JobLogger = {
  info: (message, ...details) => console.log(message, ...details),
  warn: (message, ...details) => console.warn(message, ...details),
  error: (message, ...details) => console.error(message, ...details),
};

export function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function createJobContext(options: CreateJobContextOptions = {}): Promise<JobContext> {
  const rows = await db
    .select({ id: lineAccounts.id, token: lineAccounts.channelAccessToken })
    .from(lineAccounts)
    .where(eq(lineAccounts.isActive, 1));
  const lineClients = new Map<string, LineClient>();
  for (const row of rows) lineClients.set(row.id, new LineClient(row.token));
  return {
    env,
    now: options.now ?? new Date(),
    lineClients,
    defaultLineClient: new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN),
    workerUrl: env.WORKER_URL?.trim() || undefined,
    logger: options.logger ?? consoleJobLogger,
    sleep: options.sleep ?? realSleep,
  };
}

export function jobClientForAccount(ctx: JobContext, account: { id: string; channelAccessToken: string }): LineClient {
  return ctx.lineClients.get(account.id) ?? new LineClient(account.channelAccessToken);
}

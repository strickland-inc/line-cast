// 定期実行のジョブが受け取るもの。crons/ の配線（別の担当）が createJobContext() で作って各ジョブに渡す。
// 有効な line_accounts ごとに LineClient を持ち、既定は env のトークン。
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
  /** 環境変数（`void/env`） */
  env: typeof env;
  /** ジョブの開始時刻。期限の判定と次の予定時刻の計算に使う */
  now: Date;
  /** 有効な line_accounts の id → そのトークンの LineClient */
  lineClients: ReadonlyMap<string, LineClient>;
  /** env の LINE_CHANNEL_ACCESS_TOKEN の LineClient（アカウントが決まらないときの代わり） */
  defaultLineClient: LineClient;
  /** env の WORKER_URL。計測リンクと `{{auth_url:}}` の組み立てに使う */
  workerUrl: string | undefined;
  logger: JobLogger;
  /** 送信の間の待ち。テストでは待たない関数を渡す */
  sleep(ms: number): Promise<void>;
}

/** cron のジョブ関数の形 */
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

/** 有効な line_accounts を読み、ジョブに渡すものを組み立てる */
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

/**
 * アカウントの LineClient。cron の開始時に作った有効なアカウントのものを優先し、
 * 無効なアカウントでも行があればそのトークンで作る。
 */
export function jobClientForAccount(ctx: JobContext, account: { id: string; channelAccessToken: string }): LineClient {
  return ctx.lineClients.get(account.id) ?? new LineClient(account.channelAccessToken);
}

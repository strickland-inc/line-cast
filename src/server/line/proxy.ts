// /line-api と /line-api-data の転送先。api.line.me・api-data.line.me を呼ぶのは src/server/line/ の中だけなので、転送の fetch もここに置く。
// どのパスを通すか、誰が呼べるかは src/server/platform/line-proxy.ts が決める。ここは決めない。
import { LINE_API_ORIGIN, LINE_DATA_API_ORIGIN } from './client';

export type LineProxyHost = 'api' | 'data';

export interface ForwardToLineOptions {
  host: LineProxyHost;
  method: string;
  /** `/v2/bot/...` で始まるパス。検査済みの形を渡す */
  path: string;
  /** `?a=b` の形。無ければ空文字 */
  search: string;
  /** 転送先で使うチャネルアクセストークン */
  channelAccessToken: string;
  /** Authorization 以外に付けるヘッダ（Content-Type、X-Line-Retry-Key） */
  headers?: Record<string, string>;
  body?: BodyInit;
}

/** LINE へそのまま転送し、上流の Response を返す。ネットワークの失敗は投げる */
export async function forwardToLine(options: ForwardToLineOptions): Promise<Response> {
  const origin = options.host === 'data' ? LINE_DATA_API_ORIGIN : LINE_API_ORIGIN;
  return fetch(`${origin}${options.path}${options.search}`, {
    method: options.method,
    headers: { ...options.headers, Authorization: `Bearer ${options.channelAccessToken}` },
    body: options.body,
  });
}

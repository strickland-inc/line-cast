import { LINE_API_ORIGIN, LINE_DATA_API_ORIGIN } from './client';

export type LineProxyHost = 'api' | 'data';

export interface ForwardToLineOptions {
  host: LineProxyHost;
  method: string;
  path: string;
  search: string;
  channelAccessToken: string;
  headers?: Record<string, string>;
  body?: BodyInit;
}

export async function forwardToLine(options: ForwardToLineOptions): Promise<Response> {
  const origin = options.host === 'data' ? LINE_DATA_API_ORIGIN : LINE_API_ORIGIN;
  return fetch(`${origin}${options.path}${options.search}`, {
    method: options.method,
    headers: { ...options.headers, Authorization: `Bearer ${options.channelAccessToken}` },
    body: options.body,
  });
}

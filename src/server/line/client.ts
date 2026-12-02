import { LINE_MONTHLY_LIMIT_MESSAGE, LineApiError, LineMonthlyLimitError } from './errors';
import type {
  BotInfo,
  FollowerIdsPage,
  FollowersInsight,
  Message,
  MessageQuota,
  MessageQuotaConsumption,
  NarrowcastFilter,
  NarrowcastProgress,
  NarrowcastRecipient,
  RichMenuAlias,
  RichMenuObject,
  RichMenuResponse,
  UserProfile,
} from './types';

export const LINE_API_ORIGIN = 'https://api.line.me';
export const LINE_DATA_API_ORIGIN = 'https://api-data.line.me';

export interface RequestOptions {
  body?: unknown;
  rawBody?: BodyInit;
  contentType?: string;
  host?: 'api' | 'data';
  retryKey?: string;
  headers?: Record<string, string>;
}

export interface LineResponse<T = unknown> {
  data: T;
  headers: Headers;
  status: number;
  requestId: string | null;
  retryAccepted: boolean;
  acceptedRequestId: string | null;
}

export interface SendOptions {
  retryKey?: string;
  notificationDisabled?: boolean;
  customAggregationUnits?: string[];
}

export interface SendResult {
  requestId: string | null;
  acceptedRequestId: string | null;
  retryAccepted: boolean;
  body: unknown;
}

function toSendResult(res: LineResponse): SendResult {
  return {
    requestId: res.requestId,
    acceptedRequestId: res.acceptedRequestId,
    retryAccepted: res.retryAccepted,
    body: res.data,
  };
}

const enc = encodeURIComponent;

export class LineClient {
  constructor(private readonly channelAccessToken: string) {}

  async request<T = unknown>(method: string, path: string, options: RequestOptions = {}): Promise<LineResponse<T>> {
    const origin = options.host === 'data' ? LINE_DATA_API_ORIGIN : LINE_API_ORIGIN;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.channelAccessToken}`,
      ...options.headers,
    };
    let body: BodyInit | undefined;
    if (options.rawBody !== undefined) {
      body = options.rawBody;
      if (options.contentType) headers['Content-Type'] = options.contentType;
    } else if (options.body !== undefined && method !== 'GET' && method !== 'DELETE') {
      body = JSON.stringify(options.body);
      headers['Content-Type'] = 'application/json';
    } else if (method !== 'GET' && method !== 'DELETE') {
      headers['Content-Type'] = 'application/json';
    }
    if (options.retryKey) headers['X-Line-Retry-Key'] = options.retryKey;

    const res = await fetch(`${origin}${path}`, { method, headers, body });
    const requestId = res.headers.get('x-line-request-id');
    const acceptedRequestId = res.headers.get('x-line-accepted-request-id');

    if (res.status === 409 && options.retryKey) {
      await res.body?.cancel();
      return { data: { retryAccepted: true } as T, headers: res.headers, status: 409, requestId, retryAccepted: true, acceptedRequestId };
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status === 429 && text.includes(LINE_MONTHLY_LIMIT_MESSAGE)) {
        throw new LineMonthlyLimitError(res.statusText, text, path);
      }
      throw new LineApiError(res.status, res.statusText, text, path);
    }

    const contentType = res.headers.get('content-type') ?? '';
    const data = contentType.includes('application/json') ? await res.json() : (await res.body?.cancel(), undefined);
    return { data: data as T, headers: res.headers, status: res.status, requestId, retryAccepted: false, acceptedRequestId };
  }

  async requestRaw(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const origin = options.host === 'data' ? LINE_DATA_API_ORIGIN : LINE_API_ORIGIN;
    const res = await fetch(`${origin}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.channelAccessToken}`, ...options.headers },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new LineApiError(res.status, res.statusText, text, path);
    }
    return res;
  }

  async push(to: string, messages: Message[], options: SendOptions = {}): Promise<SendResult> {
    const body: Record<string, unknown> = { to, messages };
    if (options.notificationDisabled !== undefined) body.notificationDisabled = options.notificationDisabled;
    if (options.customAggregationUnits) body.customAggregationUnits = options.customAggregationUnits;
    return toSendResult(await this.request('POST', '/v2/bot/message/push', { body, retryKey: options.retryKey }));
  }

  async reply(replyToken: string, messages: Message[], options: Pick<SendOptions, 'notificationDisabled'> = {}): Promise<SendResult> {
    const body: Record<string, unknown> = { replyToken, messages };
    if (options.notificationDisabled !== undefined) body.notificationDisabled = options.notificationDisabled;
    return toSendResult(await this.request('POST', '/v2/bot/message/reply', { body }));
  }

  async multicast(to: string[], messages: Message[], options: SendOptions = {}): Promise<SendResult> {
    const body: Record<string, unknown> = { to, messages };
    if (options.notificationDisabled !== undefined) body.notificationDisabled = options.notificationDisabled;
    if (options.customAggregationUnits) body.customAggregationUnits = options.customAggregationUnits;
    return toSendResult(await this.request('POST', '/v2/bot/message/multicast', { body, retryKey: options.retryKey }));
  }

  async broadcast(messages: Message[], options: Omit<SendOptions, 'customAggregationUnits'> = {}): Promise<SendResult> {
    const body: Record<string, unknown> = { messages };
    if (options.notificationDisabled !== undefined) body.notificationDisabled = options.notificationDisabled;
    return toSendResult(await this.request('POST', '/v2/bot/message/broadcast', { body, retryKey: options.retryKey }));
  }

  async narrowcast(
    messages: Message[],
    target: { recipient?: NarrowcastRecipient; filter?: NarrowcastFilter; limit?: { max?: number; upToRemainingQuota?: boolean } },
    options: Omit<SendOptions, 'customAggregationUnits'> = {},
  ): Promise<SendResult> {
    const body: Record<string, unknown> = { messages, ...target };
    if (options.notificationDisabled !== undefined) body.notificationDisabled = options.notificationDisabled;
    return toSendResult(await this.request('POST', '/v2/bot/message/narrowcast', { body, retryKey: options.retryKey }));
  }

  async getNarrowcastProgress(requestId: string): Promise<NarrowcastProgress> {
    const { data } = await this.request<NarrowcastProgress>('GET', `/v2/bot/message/progress/narrowcast?requestId=${enc(requestId)}`);
    return data;
  }

  async showLoadingAnimation(chatId: string, loadingSeconds: number): Promise<void> {
    await this.request('POST', '/v2/bot/chat/loading/start', { body: { chatId, loadingSeconds } });
  }

  async getProfile(userId: string): Promise<UserProfile> {
    const { data } = await this.request<UserProfile>('GET', `/v2/bot/profile/${enc(userId)}`);
    return data;
  }

  async getBotInfo(): Promise<BotInfo> {
    const { data } = await this.request<BotInfo>('GET', '/v2/bot/info');
    return data;
  }

  async getMessageQuota(): Promise<MessageQuota> {
    const { data } = await this.request<MessageQuota>('GET', '/v2/bot/message/quota');
    return data;
  }

  async getMessageQuotaConsumption(): Promise<MessageQuotaConsumption> {
    const { data } = await this.request<MessageQuotaConsumption>('GET', '/v2/bot/message/quota/consumption');
    return data;
  }

  async getFollowerIds(limit = 1000, start?: string): Promise<FollowerIdsPage> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (start) params.set('start', start);
    const { data } = await this.request<FollowerIdsPage>('GET', `/v2/bot/followers/ids?${params}`);
    return data;
  }

  async getMessageContent(messageId: string): Promise<Response> {
    return this.requestRaw('GET', `/v2/bot/message/${enc(messageId)}/content`, { host: 'data' });
  }

  async getMessageEventInsight(requestId: string): Promise<unknown> {
    const { data } = await this.request('GET', `/v2/bot/insight/message/event?requestId=${enc(requestId)}`);
    return data;
  }

  async getUnitInsight(customAggregationUnit: string, from: string, to: string): Promise<unknown> {
    const params = new URLSearchParams({ customAggregationUnit, from, to });
    const { data } = await this.request('GET', `/v2/bot/insight/message/event/aggregation?${params}`);
    return data;
  }

  async getFollowersInsight(date: string): Promise<FollowersInsight> {
    const { data } = await this.request<FollowersInsight>('GET', `/v2/bot/insight/followers?date=${enc(date)}`);
    return data;
  }

  async getRichMenuList(): Promise<{ richmenus: RichMenuResponse[] }> {
    const { data } = await this.request<{ richmenus: RichMenuResponse[] }>('GET', '/v2/bot/richmenu/list');
    return data;
  }

  async getRichMenu(richMenuId: string): Promise<RichMenuResponse> {
    const { data } = await this.request<RichMenuResponse>('GET', `/v2/bot/richmenu/${enc(richMenuId)}`);
    return data;
  }

  async createRichMenu(menu: RichMenuObject): Promise<{ richMenuId: string }> {
    const { data } = await this.request<{ richMenuId: string }>('POST', '/v2/bot/richmenu', { body: menu });
    return data;
  }

  async validateRichMenu(menu: RichMenuObject): Promise<void> {
    await this.request('POST', '/v2/bot/richmenu/validate', { body: menu });
  }

  async deleteRichMenu(richMenuId: string): Promise<void> {
    await this.request('DELETE', `/v2/bot/richmenu/${enc(richMenuId)}`);
  }

  async uploadRichMenuImage(
    richMenuId: string,
    image: ArrayBuffer | Uint8Array,
    contentType: 'image/png' | 'image/jpeg' = 'image/png',
  ): Promise<void> {
    await this.request('POST', `/v2/bot/richmenu/${enc(richMenuId)}/content`, {
      host: 'data',
      rawBody: image as BodyInit,
      contentType,
    });
  }

  async downloadRichMenuImage(richMenuId: string): Promise<Response> {
    return this.requestRaw('GET', `/v2/bot/richmenu/${enc(richMenuId)}/content`, { host: 'data' });
  }

  async setDefaultRichMenu(richMenuId: string): Promise<void> {
    await this.request('POST', `/v2/bot/user/all/richmenu/${enc(richMenuId)}`);
  }

  async getDefaultRichMenuId(): Promise<string | null> {
    try {
      const { data } = await this.request<{ richMenuId: string }>('GET', '/v2/bot/user/all/richmenu');
      return data.richMenuId;
    } catch (err) {
      if (err instanceof LineApiError && err.status === 404) return null;
      throw err;
    }
  }

  async cancelDefaultRichMenu(): Promise<void> {
    await this.request('DELETE', '/v2/bot/user/all/richmenu');
  }

  async linkRichMenuToUser(userId: string, richMenuId: string): Promise<void> {
    await this.request('POST', `/v2/bot/user/${enc(userId)}/richmenu/${enc(richMenuId)}`);
  }

  async linkRichMenuToUsers(userIds: string[], richMenuId: string): Promise<void> {
    await this.request('POST', '/v2/bot/richmenu/bulk/link', { body: { richMenuId, userIds } });
  }

  async unlinkRichMenuFromUser(userId: string): Promise<void> {
    await this.request('DELETE', `/v2/bot/user/${enc(userId)}/richmenu`);
  }

  async unlinkRichMenuFromUsers(userIds: string[]): Promise<void> {
    await this.request('POST', '/v2/bot/richmenu/bulk/unlink', { body: { userIds } });
  }

  async getRichMenuIdOfUser(userId: string): Promise<{ richMenuId: string }> {
    const { data } = await this.request<{ richMenuId: string }>('GET', `/v2/bot/user/${enc(userId)}/richmenu`);
    return data;
  }

  async createRichMenuAlias(richMenuAliasId: string, richMenuId: string): Promise<void> {
    await this.request('POST', '/v2/bot/richmenu/alias', { body: { richMenuAliasId, richMenuId } });
  }

  async updateRichMenuAlias(richMenuAliasId: string, richMenuId: string): Promise<void> {
    await this.request('POST', `/v2/bot/richmenu/alias/${enc(richMenuAliasId)}`, { body: { richMenuId } });
  }

  async deleteRichMenuAlias(richMenuAliasId: string): Promise<void> {
    await this.request('DELETE', `/v2/bot/richmenu/alias/${enc(richMenuAliasId)}`);
  }

  async getRichMenuAlias(richMenuAliasId: string): Promise<RichMenuAlias> {
    const { data } = await this.request<RichMenuAlias>('GET', `/v2/bot/richmenu/alias/${enc(richMenuAliasId)}`);
    return data;
  }

  async getRichMenuAliasList(): Promise<{ aliases: RichMenuAlias[] }> {
    const { data } = await this.request<{ aliases: RichMenuAlias[] }>('GET', '/v2/bot/richmenu/alias/list');
    return data;
  }
}

// LINE アカウントの応答の形。
// 一覧と staff 向けは秘密を含めない。owner・admin の GET と PUT は秘密を `****末尾4字` に伏せる。
// 平文の秘密を返すのは POST（呼び出し側が自分で入れた値）だけ。
import type { lineAccounts } from '@schema';

export type LineAccountRow = typeof lineAccounts.$inferSelect;

export interface SerializedLineAccount {
  id: string;
  channelId: string;
  name: string;
  isActive: boolean;
  country: string | null;
  role: string | null;
  displayOrder: number;
  loginChannelId: string | null;
  liffId: string | null;
  ogSiteName: string | null;
  ogDefaultImageUrl: string | null;
  ogDefaultDescription: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedLineAccountWithSecrets extends SerializedLineAccount {
  channelAccessToken: string | null;
  channelSecret: string | null;
  loginChannelSecret: string | null;
}

export function serializeLineAccount(row: LineAccountRow): SerializedLineAccount {
  return {
    id: row.id,
    channelId: row.channelId,
    name: row.name,
    isActive: Boolean(row.isActive),
    country: row.country,
    role: row.role,
    displayOrder: row.displayOrder,
    // login_channel_id と liff_id は公開される識別子なので一覧にも出す
    loginChannelId: row.loginChannelId,
    liffId: row.liffId,
    ogSiteName: row.ogSiteName,
    ogDefaultImageUrl: row.ogDefaultImageUrl,
    ogDefaultDescription: row.ogDefaultDescription,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 末尾4字だけ見せる。設定済みかどうかを画面が分かれば足りる */
export function maskSecret(value: string | null | undefined): string | null {
  if (!value) return null;
  return `****${value.slice(-4)}`;
}

export function serializeLineAccountMasked(row: LineAccountRow): SerializedLineAccountWithSecrets {
  return {
    ...serializeLineAccount(row),
    channelAccessToken: maskSecret(row.channelAccessToken),
    channelSecret: maskSecret(row.channelSecret),
    loginChannelSecret: maskSecret(row.loginChannelSecret),
  };
}

export function serializeLineAccountFull(row: LineAccountRow): SerializedLineAccountWithSecrets {
  return {
    ...serializeLineAccount(row),
    channelAccessToken: row.channelAccessToken,
    channelSecret: row.channelSecret,
    loginChannelSecret: row.loginChannelSecret,
  };
}

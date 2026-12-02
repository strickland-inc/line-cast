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
    loginChannelId: row.loginChannelId,
    liffId: row.liffId,
    ogSiteName: row.ogSiteName,
    ogDefaultImageUrl: row.ogDefaultImageUrl,
    ogDefaultDescription: row.ogDefaultDescription,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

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

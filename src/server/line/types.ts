// LINE Messaging API の型。使う範囲だけを持つ。仕様は https://developers.line.biz/ja/reference/messaging-api/

// ─── 送るメッセージ ───────────────────────────────────────────────────────────

export interface QuickReplyItem {
  type: 'action';
  imageUrl?: string;
  action: Action;
}

interface MessageCommon {
  quickReply?: { items: QuickReplyItem[] };
  sender?: { name?: string; iconUrl?: string };
}

export interface TextMessage extends MessageCommon {
  type: 'text';
  text: string;
  emojis?: Array<{ index: number; productId: string; emojiId: string }>;
  quoteToken?: string;
}

export interface ImageMessage extends MessageCommon {
  type: 'image';
  originalContentUrl: string;
  previewImageUrl: string;
}

export interface VideoMessage extends MessageCommon {
  type: 'video';
  originalContentUrl: string;
  previewImageUrl: string;
  trackingId?: string;
}

export interface AudioMessage extends MessageCommon {
  type: 'audio';
  originalContentUrl: string;
  duration: number;
}

export interface StickerMessage extends MessageCommon {
  type: 'sticker';
  packageId: string;
  stickerId: string;
}

export interface LocationMessage extends MessageCommon {
  type: 'location';
  title: string;
  address: string;
  latitude: number;
  longitude: number;
}

/** Flex の中身は形が大きいので、ここでは JSON として持つ */
export type FlexContainer = { type: 'bubble' | 'carousel'; [key: string]: unknown };

export interface FlexMessage extends MessageCommon {
  type: 'flex';
  altText: string;
  contents: FlexContainer;
}

export interface TemplateMessage extends MessageCommon {
  type: 'template';
  altText: string;
  template: { type: 'buttons' | 'confirm' | 'carousel' | 'image_carousel'; [key: string]: unknown };
}

export interface ImagemapMessage extends MessageCommon {
  type: 'imagemap';
  baseUrl: string;
  altText: string;
  baseSize: { width: number; height: number };
  actions: Array<Record<string, unknown>>;
  video?: Record<string, unknown>;
}

export type Message =
  | TextMessage
  | ImageMessage
  | VideoMessage
  | AudioMessage
  | StickerMessage
  | LocationMessage
  | FlexMessage
  | TemplateMessage
  | ImagemapMessage;

export type Action =
  | { type: 'postback'; label?: string; data: string; displayText?: string; inputOption?: string; fillInText?: string }
  | { type: 'message'; label?: string; text: string }
  | { type: 'uri'; label?: string; uri: string; altUri?: { desktop: string } }
  | { type: 'datetimepicker'; label?: string; data: string; mode: 'date' | 'time' | 'datetime'; initial?: string; max?: string; min?: string }
  | { type: 'camera' | 'cameraRoll' | 'location'; label: string }
  | { type: 'richmenuswitch'; label?: string; richMenuAliasId: string; data: string }
  | { type: 'clipboard'; label?: string; clipboardText: string };

// ─── プロフィール、アカウント、上限 ─────────────────────────────────────────

export interface UserProfile {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  statusMessage?: string;
  language?: string;
}

export interface BotInfo {
  userId: string;
  basicId: string;
  premiumId?: string;
  displayName: string;
  pictureUrl?: string;
  chatMode: 'chat' | 'bot';
  markAsReadMode: 'auto' | 'manual';
}

/** type が 'limited' なら value がプランの月間の上限。'none' なら上限なし */
export interface MessageQuota {
  type: 'none' | 'limited' | string;
  value?: number;
}

export interface MessageQuotaConsumption {
  totalUsage: number;
}

export interface FollowersInsight {
  status: string;
  followers?: number;
  targetedReaches?: number;
  blocks?: number;
}

export interface FollowerIdsPage {
  userIds: string[];
  next?: string;
}

// ─── リッチメニュー ──────────────────────────────────────────────────────────

export interface RichMenuArea {
  bounds: { x: number; y: number; width: number; height: number };
  action: Action;
}

export interface RichMenuObject {
  size: { width: number; height: number };
  selected: boolean;
  name: string;
  chatBarText: string;
  areas: RichMenuArea[];
}

export interface RichMenuResponse extends RichMenuObject {
  richMenuId: string;
}

export interface RichMenuAlias {
  richMenuAliasId: string;
  richMenuId: string;
}

// ─── narrowcast ─────────────────────────────────────────────────────────────

/** narrowcast の recipient と filter は形が大きいので、JSON として持つ */
export type NarrowcastRecipient = { type: 'audience' | 'redelivery' | 'operator'; [key: string]: unknown };
export type NarrowcastFilter = { demographic: Record<string, unknown> };

export interface NarrowcastProgress {
  phase: 'waiting' | 'sending' | 'succeeded' | 'failed';
  successCount?: number;
  failureCount?: number;
  targetCount?: number;
  failedDescription?: string;
  errorCode?: number;
  acceptedTime?: string;
  completedTime?: string;
}

// ─── Webhook のイベント ──────────────────────────────────────────────────────

export type Source =
  | { type: 'user'; userId: string }
  | { type: 'group'; groupId: string; userId?: string }
  | { type: 'room'; roomId: string; userId?: string };

export type EventMessage =
  | { type: 'text'; id: string; text: string; quoteToken?: string; emojis?: unknown[]; mention?: unknown }
  | { type: 'image' | 'video' | 'audio'; id: string; duration?: number; contentProvider: { type: 'line' | 'external'; originalContentUrl?: string; previewImageUrl?: string } }
  | { type: 'file'; id: string; fileName: string; fileSize: number }
  | { type: 'location'; id: string; title?: string; address?: string; latitude: number; longitude: number }
  | { type: 'sticker'; id: string; packageId: string; stickerId: string; stickerResourceType: string };

interface BaseEvent {
  timestamp: number;
  source: Source;
  webhookEventId: string;
  deliveryContext: { isRedelivery: boolean };
  mode: 'active' | 'standby' | 'channel';
}

export interface MessageEvent extends BaseEvent {
  type: 'message';
  replyToken: string;
  message: EventMessage;
}

export interface FollowEvent extends BaseEvent {
  type: 'follow';
  replyToken: string;
  follow?: { isUnblocked: boolean };
}

export interface UnfollowEvent extends BaseEvent {
  type: 'unfollow';
}

export interface PostbackEvent extends BaseEvent {
  type: 'postback';
  replyToken: string;
  postback: { data: string; params?: Record<string, string> };
}

export interface OtherEvent extends BaseEvent {
  type: 'join' | 'leave' | 'memberJoined' | 'memberLeft' | 'beacon' | 'accountLink' | 'things' | 'unsend' | 'videoPlayComplete';
  replyToken?: string;
  [key: string]: unknown;
}

export type WebhookEvent = MessageEvent | FollowEvent | UnfollowEvent | PostbackEvent | OtherEvent;

export interface WebhookBody {
  destination: string;
  events: WebhookEvent[];
}

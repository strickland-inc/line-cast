// line-harness-oss の D1 と同じ形を保つ（既存のデータをそのまま使えるように）。
// 列や制約を変えるときは db/migrations に SQL を足し、ここも合わせる。
// CHECK 制約は SQL の migration 側にあり、ここでは text の enum として型だけを持つ。
import { sql } from "void/db";
import {
  blob,
  index,
  integer,
  numeric,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
  type AnySQLiteColumn,
} from "void/schema-d1";

export const accountHealthLogs = sqliteTable(
  "account_health_logs",
  {
    id: text("id").primaryKey(),
    lineAccountId: text("line_account_id").notNull(),
    errorCode: integer("error_code"),
    errorCount: integer("error_count").notNull().default(0),
    checkPeriod: text("check_period").notNull(),
    riskLevel: text("risk_level", { enum: ["normal", "warning", "danger"] }).notNull().default("normal"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_health_logs_account_created_at").on(t.lineAccountId, t.createdAt),
  ],
);

export const accountMigrations = sqliteTable("account_migrations", {
  id: text("id").primaryKey(),
  fromAccountId: text("from_account_id").notNull(),
  toAccountId: text("to_account_id").notNull(),
  status: text("status", { enum: ["pending", "in_progress", "completed", "failed"] }).notNull().default("pending"),
  migratedCount: integer("migrated_count").notNull().default(0),
  totalCount: integer("total_count").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  completedAt: text("completed_at"),
});

export const accountSettings = sqliteTable(
  "account_settings",
  {
    id: text("id").primaryKey(),
    lineAccountId: text("line_account_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    unique("account_settings_line_account_id_key_unique").on(t.lineAccountId, t.key),
  ],
);

export const adConversionLogs = sqliteTable(
  "ad_conversion_logs",
  {
    id: text("id").primaryKey(),
    adPlatformId: text("ad_platform_id").notNull(),
    friendId: text("friend_id").notNull(),
    conversionPointId: text("conversion_point_id"),
    eventName: text("event_name").notNull(),
    clickId: text("click_id"),
    clickIdType: text("click_id_type"),
    status: text("status").default("pending"),
    requestBody: text("request_body"),
    responseBody: text("response_body"),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_ad_conversion_logs_status").on(t.status),
    index("idx_ad_conversion_logs_platform").on(t.adPlatformId),
    index("idx_ad_conversion_logs_friend").on(t.friendId),
  ],
);

export const adPlatforms = sqliteTable("ad_platforms", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  displayName: text("display_name"),
  config: text("config").notNull().default("{}"),
  isActive: integer("is_active").default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

export const adminUsers = sqliteTable("admin_users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

export const affiliateClicks = sqliteTable(
  "affiliate_clicks",
  {
    id: text("id").primaryKey(),
    affiliateId: text("affiliate_id").notNull().references((): AnySQLiteColumn => affiliates.id, { onDelete: "cascade" }),
    url: text("url"),
    ipAddress: text("ip_address"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_affiliate_clicks_affiliate").on(t.affiliateId),
  ],
);

export const affiliateLinks = sqliteTable(
  "affiliate_links",
  {
    id: text("id").primaryKey(),
    affiliateId: text("affiliate_id").notNull().references((): AnySQLiteColumn => affiliates.id),
    refCode: text("ref_code").notNull().unique(),
    label: text("label"),
    lineAccountId: text("line_account_id").references((): AnySQLiteColumn => lineAccounts.id),
    offerId: text("offer_id").references((): AnySQLiteColumn => affiliateOffers.id),
    isActive: integer("is_active").notNull().default(1),
    createdAt: text("created_at").notNull(),
    clickCount: integer("click_count").notNull().default(0),
  },
  (t) => [
    index("idx_affiliate_links_offer").on(t.offerId),
    index("idx_affiliate_links_affiliate").on(t.affiliateId),
  ],
);

export const affiliateOffers = sqliteTable("affiliate_offers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  rewardAmount: integer("reward_amount").notNull().default(0),
  rewardMiles: integer("reward_miles").notNull().default(0),
  mileageProgramId: text("mileage_program_id").notNull().default("default").references((): AnySQLiteColumn => mileagePrograms.id),
  lineAccountId: text("line_account_id").references((): AnySQLiteColumn => lineAccounts.id),
  tagId: text("tag_id").references((): AnySQLiteColumn => tags.id),
  scenarioId: text("scenario_id").references((): AnySQLiteColumn => scenarios.id),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull(),
});

export const affiliates = sqliteTable(
  "affiliates",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    code: text("code").notNull().unique(),
    commissionRate: real("commission_rate").notNull().default(0),
    isActive: integer("is_active").notNull().default(1),
    friendId: text("friend_id").references((): AnySQLiteColumn => friends.id),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    uniqueIndex("idx_affiliates_friend").on(t.friendId).where(sql`friend_id IS NOT NULL`),
  ],
);

export const autoReplies = sqliteTable(
  "auto_replies",
  {
    id: text("id").primaryKey(),
    keyword: text("keyword").notNull(),
    matchType: text("match_type", { enum: ["exact", "contains"] }).notNull().default("exact"),
    responseType: text("response_type").notNull().default("text"),
    responseContent: text("response_content").notNull(),
    templateId: text("template_id").references((): AnySQLiteColumn => templates.id, { onDelete: "set null" }),
    lineAccountId: text("line_account_id"),
    isActive: integer("is_active").notNull().default(1),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_auto_replies_template_id").on(t.templateId),
  ],
);

export const automationLogs = sqliteTable(
  "automation_logs",
  {
    id: text("id").primaryKey(),
    automationId: text("automation_id").notNull().references((): AnySQLiteColumn => automations.id, { onDelete: "cascade" }),
    friendId: text("friend_id").references((): AnySQLiteColumn => friends.id, { onDelete: "set null" }),
    eventData: text("event_data"),
    actionsResult: text("actions_result"),
    status: text("status", { enum: ["success", "partial", "failed"] }).notNull().default("success"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_automation_logs_automation").on(t.automationId),
  ],
);

export const automations = sqliteTable(
  "automations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    eventType: text("event_type").notNull(),
    conditions: text("conditions").notNull().default("{}"),
    actions: text("actions").notNull().default("[]"),
    isActive: integer("is_active").notNull().default(1),
    priority: integer("priority").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    lineAccountId: text("line_account_id"),
  },
  (t) => [
    index("idx_automations_event").on(t.eventType),
    index("idx_automations_active").on(t.isActive),
  ],
);

export const bookingIdempotencyKeys = sqliteTable(
  "booking_idempotency_keys",
  {
    key: text("key").primaryKey(),
    lineAccountId: text("line_account_id").notNull(),
    friendId: text("friend_id").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: text("response_body").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    index("idx_idempotency_expires").on(t.expiresAt),
  ],
);

export const bookingReminders = sqliteTable(
  "booking_reminders",
  {
    id: text("id").primaryKey(),
    bookingId: text("booking_id").notNull().references((): AnySQLiteColumn => bookings.id),
    kind: text("kind", { enum: ["day_before", "hours_before"] }).notNull(),
    scheduledAt: text("scheduled_at").notNull(),
    sentAt: text("sent_at"),
    status: text("status", { enum: ["pending", "sent", "failed", "failed_permanent", "cancelled"] }).notNull().default("pending"),
    retryCount: integer("retry_count").notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [
    index("idx_reminders_status_scheduled").on(t.status, t.scheduledAt),
  ],
);

export const bookings = sqliteTable(
  "bookings",
  {
    id: text("id").primaryKey(),
    lineAccountId: text("line_account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id),
    staffId: text("staff_id").notNull().references((): AnySQLiteColumn => staff.id),
    menuId: text("menu_id").notNull().references((): AnySQLiteColumn => menus.id),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    blockEndsAt: text("block_ends_at").notNull(),
    status: text("status", { enum: ["requested", "confirmed", "rejected", "expired", "cancelled", "completed", "no_show"] }).notNull(),
    customerNote: text("customer_note"),
    internalNote: text("internal_note"),
    priceAtBooking: integer("price_at_booking").notNull(),
    requestedAt: text("requested_at").notNull(),
    decidedAt: text("decided_at"),
    decidedByStaffId: text("decided_by_staff_id"),
    externalEventId: text("external_event_id"),
    externalCalendarId: text("external_calendar_id"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_bookings_staff_overlap").on(t.staffId, t.status, t.startsAt, t.blockEndsAt),
    index("idx_bookings_friend_starts").on(t.friendId, t.startsAt),
    index("idx_bookings_account_status_starts").on(t.lineAccountId, t.status, t.startsAt),
  ],
);

export const broadcastInsights = sqliteTable(
  "broadcast_insights",
  {
    id: text("id").primaryKey(),
    broadcastId: text("broadcast_id").notNull().references((): AnySQLiteColumn => broadcasts.id, { onDelete: "cascade" }),
    delivered: integer("delivered"),
    uniqueImpression: integer("unique_impression"),
    uniqueClick: integer("unique_click"),
    uniqueMediaPlayed: integer("unique_media_played"),
    openRate: real("open_rate"),
    clickRate: real("click_rate"),
    rawResponse: text("raw_response"),
    status: text("status", { enum: ["pending", "ready", "failed"] }).notNull(),
    retryCount: integer("retry_count").notNull().default(0),
    fetchedAt: text("fetched_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_broadcast_insights_status").on(t.status),
    index("idx_broadcast_insights_broadcast_id").on(t.broadcastId),
  ],
);

export const broadcasts = sqliteTable(
  "broadcasts",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    messageType: text("message_type", { enum: ["text", "image", "flex"] }).notNull(),
    messageContent: text("message_content").notNull(),
    targetType: text("target_type", { enum: ["all", "tag", "segment", "multi-account-dedup"] }).notNull().default("all"),
    targetTagId: text("target_tag_id").references((): AnySQLiteColumn => tags.id, { onDelete: "set null" }),
    status: text("status", { enum: ["draft", "scheduled", "sending", "sent"] }).notNull().default("draft"),
    scheduledAt: text("scheduled_at"),
    sentAt: text("sent_at"),
    totalCount: integer("total_count").notNull().default(0),
    successCount: integer("success_count").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    lineAccountId: text("line_account_id"),
    altText: text("alt_text"),
    lineRequestId: text("line_request_id"),
    aggregationUnit: text("aggregation_unit"),
    batchOffset: integer("batch_offset").notNull().default(0),
    segmentConditions: text("segment_conditions"),
    accountIds: text("account_ids"),
    dedupPriority: text("dedup_priority"),
    failedAccountIds: text("failed_account_ids"),
    dedupProgress: text("dedup_progress"),
    batchLockAt: text("batch_lock_at"),
    trackLinks: integer("track_links").notNull().default(1),
    lastError: text("last_error"),
  },
  (t) => [
    index("idx_broadcasts_status").on(t.status),
  ],
);

export const calendarBookings = sqliteTable(
  "calendar_bookings",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id").notNull().references((): AnySQLiteColumn => googleCalendarConnections.id, { onDelete: "cascade" }),
    friendId: text("friend_id").references((): AnySQLiteColumn => friends.id, { onDelete: "set null" }),
    eventId: text("event_id"),
    title: text("title").notNull(),
    startAt: text("start_at").notNull(),
    endAt: text("end_at").notNull(),
    status: text("status", { enum: ["confirmed", "cancelled", "completed"] }).notNull().default("confirmed"),
    metadata: text("metadata"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_calendar_bookings_start").on(t.startAt),
    index("idx_calendar_bookings_friend").on(t.friendId),
  ],
);

export const chats = sqliteTable(
  "chats",
  {
    id: text("id").primaryKey(),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    operatorId: text("operator_id").references((): AnySQLiteColumn => operators.id, { onDelete: "set null" }),
    status: text("status", { enum: ["unread", "in_progress", "resolved"] }).notNull().default("unread"),
    notes: text("notes"),
    lastMessageAt: text("last_message_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    lineAccountId: text("line_account_id"),
  },
  (t) => [
    index("idx_chats_status").on(t.status),
    index("idx_chats_operator").on(t.operatorId),
    uniqueIndex("idx_chats_friend_unique").on(t.friendId),
  ],
);

export const conversionEvents = sqliteTable(
  "conversion_events",
  {
    id: text("id").primaryKey(),
    conversionPointId: text("conversion_point_id").notNull().references((): AnySQLiteColumn => conversionPoints.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    userId: text("user_id"),
    affiliateCode: text("affiliate_code"),
    metadata: text("metadata"),
    affiliateId: text("affiliate_id").references((): AnySQLiteColumn => affiliates.id),
    attributedRefCode: text("attributed_ref_code"),
    approvalStatus: text("approval_status", { enum: ["pending", "approved", "rejected"] }),
    approvedAt: text("approved_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_conversion_events_point").on(t.conversionPointId),
    index("idx_conversion_events_friend").on(t.friendId),
    index("idx_conversion_events_affiliate").on(t.affiliateCode),
  ],
);

export const conversionPoints = sqliteTable("conversion_points", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  eventType: text("event_type").notNull(),
  value: real("value"),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

export const engagementEvents = sqliteTable(
  "engagement_events",
  {
    id: text("id").primaryKey(),
    programId: text("program_id").notNull().references((): AnySQLiteColumn => mileagePrograms.id),
    idempotencyKey: text("idempotency_key").notNull(),
    eventType: text("event_type").notNull(),
    source: text("source").notNull(),
    sourceEventId: text("source_event_id"),
    actorUserId: text("actor_user_id").references((): AnySQLiteColumn => users.id),
    actorFriendId: text("actor_friend_id").references((): AnySQLiteColumn => friends.id),
    subjectUserId: text("subject_user_id").references((): AnySQLiteColumn => users.id),
    subjectFriendId: text("subject_friend_id").references((): AnySQLiteColumn => friends.id),
    identityProvider: text("identity_provider"),
    identitySubject: text("identity_subject"),
    metadata: text("metadata"),
    occurredAt: text("occurred_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_engagement_events_source").on(t.source, t.sourceEventId),
    index("idx_engagement_events_actor_user").on(t.programId, t.actorUserId, t.occurredAt),
    index("idx_engagement_events_actor_friend").on(t.programId, t.actorFriendId, t.occurredAt),
    unique("engagement_events_program_id_idempotency_key_unique").on(t.programId, t.idempotencyKey),
  ],
);

export const entryRoutes = sqliteTable(
  "entry_routes",
  {
    id: text("id").primaryKey(),
    refCode: text("ref_code").notNull().unique(),
    name: text("name").notNull(),
    tagId: text("tag_id").references((): AnySQLiteColumn => tags.id, { onDelete: "set null" }),
    scenarioId: text("scenario_id").references((): AnySQLiteColumn => scenarios.id, { onDelete: "set null" }),
    redirectUrl: text("redirect_url"),
    isActive: integer("is_active").notNull().default(1),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
    poolId: text("pool_id").references((): AnySQLiteColumn => trafficPools.id, { onDelete: "set null" }),
    introTemplateId: text("intro_template_id").references((): AnySQLiteColumn => messageTemplates.id, { onDelete: "set null" }),
    runAccountFriendAddScenarios: integer("run_account_friend_add_scenarios").notNull().default(1),
  },
  (t) => [
    index("idx_entry_routes_ref").on(t.refCode),
    index("idx_entry_routes_pool").on(t.poolId),
  ],
);

export const eventBookingIdempotencyKeys = sqliteTable(
  "event_booking_idempotency_keys",
  {
    key: text("key").primaryKey(),
    lineAccountId: text("line_account_id").notNull(),
    friendId: text("friend_id").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: text("response_body").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    index("idx_event_booking_idempotency_expires").on(t.expiresAt),
  ],
);

export const eventBookingReminders = sqliteTable(
  "event_booking_reminders",
  {
    id: text("id").primaryKey(),
    bookingId: text("booking_id").notNull().references((): AnySQLiteColumn => eventBookings.id),
    kind: text("kind", { enum: ["day_before", "hours_before"] }).notNull(),
    scheduledAt: text("scheduled_at").notNull(),
    sentAt: text("sent_at"),
    status: text("status", { enum: ["pending", "sent", "failed", "failed_permanent", "cancelled"] }).notNull().default("pending"),
    retryCount: integer("retry_count").notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [
    index("idx_event_booking_reminders_status_scheduled").on(t.status, t.scheduledAt),
  ],
);

export const eventBookings = sqliteTable(
  "event_bookings",
  {
    id: text("id").primaryKey(),
    lineAccountId: text("line_account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id),
    eventId: text("event_id").notNull().references((): AnySQLiteColumn => events.id),
    slotId: text("slot_id").notNull().references((): AnySQLiteColumn => eventSlots.id),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id),
    status: text("status", { enum: ["requested", "confirmed", "rejected", "cancelled", "expired", "no_show", "attended"] }).notNull(),
    customerNote: text("customer_note"),
    internalNote: text("internal_note"),
    requestedAt: text("requested_at").notNull(),
    decidedAt: text("decided_at"),
    decidedByStaffId: text("decided_by_staff_id"),
    cancelledAt: text("cancelled_at"),
    cancelledBy: text("cancelled_by", { enum: ["friend", "admin", "system"] }),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    identityKey: text("identity_key"),
  },
  (t) => [
    index("idx_event_bookings_slot_status").on(t.slotId, t.status),
    index("idx_event_bookings_identity_status").on(t.eventId, t.identityKey, t.status),
    index("idx_event_bookings_friend_requested").on(t.friendId, t.requestedAt),
    index("idx_event_bookings_account_status_event").on(t.lineAccountId, t.status, t.eventId),
  ],
);

export const eventSlots = sqliteTable(
  "event_slots",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").notNull().references((): AnySQLiteColumn => events.id),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    capacity: integer("capacity"),
    isActive: integer("is_active").notNull().default(1),
    sortOrder: integer("sort_order").notNull().default(0),
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_event_slots_event_starts").on(t.eventId, t.startsAt),
  ],
);

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    lineAccountId: text("line_account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id),
    name: text("name").notNull(),
    venueName: text("venue_name"),
    venueUrl: text("venue_url"),
    imageUrl: text("image_url"),
    description: text("description"),
    descriptionCentered: integer("description_centered").notNull().default(0),
    maxBookingsPerFriend: integer("max_bookings_per_friend"),
    requiresApproval: integer("requires_approval").notNull().default(0),
    cancelDeadlineHoursBefore: integer("cancel_deadline_hours_before"),
    reminderDayBeforeEnabled: integer("reminder_day_before_enabled").notNull().default(1),
    reminderHoursBefore: integer("reminder_hours_before"),
    isPublished: integer("is_published").notNull().default(0),
    folderId: text("folder_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    targetType: text("target_type", { enum: ["single", "multi-account-dedup"] }).notNull().default("single"),
    accountIds: text("account_ids"),
    dedupPriority: text("dedup_priority"),
    failedAccountIds: text("failed_account_ids"),
    confirmationMessageExtra: text("confirmation_message_extra"),
    reminderMessageExtra: text("reminder_message_extra"),
    ogTitle: text("og_title"),
    ogDescription: text("og_description"),
    ogImageUrl: text("og_image_url"),
  },
  (t) => [
    index("idx_events_account_published_sort").on(t.lineAccountId, t.isPublished, t.sortOrder),
  ],
);

export const formOpens = sqliteTable(
  "form_opens",
  {
    id: text("id").primaryKey(),
    formId: text("form_id").notNull(),
    friendId: text("friend_id"),
    friendName: text("friend_name"),
    openedAt: text("opened_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_form_opens_form").on(t.formId, t.openedAt),
  ],
);

export const formSubmissions = sqliteTable(
  "form_submissions",
  {
    id: text("id").primaryKey(),
    formId: text("form_id").notNull().references((): AnySQLiteColumn => forms.id, { onDelete: "cascade" }),
    friendId: text("friend_id").references((): AnySQLiteColumn => friends.id, { onDelete: "set null" }),
    data: text("data").notNull().default("{}"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_form_submissions_friend").on(t.friendId),
    index("idx_form_submissions_form").on(t.formId),
  ],
);

export const forms = sqliteTable("forms", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  fields: text("fields").notNull().default("[]"),
  onSubmitTagId: text("on_submit_tag_id").references((): AnySQLiteColumn => tags.id, { onDelete: "set null" }),
  onSubmitScenarioId: text("on_submit_scenario_id").references((): AnySQLiteColumn => scenarios.id, { onDelete: "set null" }),
  saveToMetadata: integer("save_to_metadata").notNull().default(1),
  isActive: integer("is_active").notNull().default(1),
  submitCount: integer("submit_count").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  onSubmitMessageType: text("on_submit_message_type", { enum: ["text", "flex"] }),
  onSubmitMessageContent: text("on_submit_message_content"),
  onSubmitWebhookUrl: text("on_submit_webhook_url"),
  onSubmitWebhookHeaders: text("on_submit_webhook_headers"),
  onSubmitWebhookFailMessage: text("on_submit_webhook_fail_message"),
  ogTitle: text("og_title"),
  ogDescription: text("og_description"),
  ogImageUrl: text("og_image_url"),
});

export const friendReminderDeliveries = sqliteTable(
  "friend_reminder_deliveries",
  {
    id: text("id").primaryKey(),
    friendReminderId: text("friend_reminder_id").notNull().references((): AnySQLiteColumn => friendReminders.id, { onDelete: "cascade" }),
    reminderStepId: text("reminder_step_id").notNull().references((): AnySQLiteColumn => reminderSteps.id, { onDelete: "cascade" }),
    deliveredAt: text("delivered_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    unique("friend_reminder_deliveries_friend_reminder_id_reminder_step_id_unique").on(t.friendReminderId, t.reminderStepId),
  ],
);

export const friendReminders = sqliteTable(
  "friend_reminders",
  {
    id: text("id").primaryKey(),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    reminderId: text("reminder_id").notNull().references((): AnySQLiteColumn => reminders.id, { onDelete: "cascade" }),
    targetDate: text("target_date").notNull(),
    status: text("status", { enum: ["active", "completed", "cancelled"] }).notNull().default("active"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_friend_reminders_status").on(t.status),
    index("idx_friend_reminders_friend").on(t.friendId),
  ],
);

export const friendScenarios = sqliteTable(
  "friend_scenarios",
  {
    id: text("id").primaryKey(),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    scenarioId: text("scenario_id").notNull().references((): AnySQLiteColumn => scenarios.id, { onDelete: "cascade" }),
    currentStepOrder: integer("current_step_order").notNull().default(0),
    status: text("status", { enum: ["active", "paused", "completed", "delivering"] }).notNull().default("active"),
    startedAt: text("started_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    nextDeliveryAt: text("next_delivery_at"),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    uniqueIndex("idx_friend_scenarios_unique").on(t.friendId, t.scenarioId).where(sql`status != 'completed'`),
    index("idx_friend_scenarios_status").on(t.status),
    index("idx_friend_scenarios_next_delivery_at").on(t.nextDeliveryAt),
    index("idx_friend_scenarios_friend_id").on(t.friendId),
  ],
);

export const friendScores = sqliteTable(
  "friend_scores",
  {
    id: text("id").primaryKey(),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    scoringRuleId: text("scoring_rule_id").references((): AnySQLiteColumn => scoringRules.id, { onDelete: "set null" }),
    scoreChange: integer("score_change").notNull(),
    reason: text("reason"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_friend_scores_friend").on(t.friendId),
    index("idx_friend_scores_created").on(t.createdAt),
  ],
);

export const friendTags = sqliteTable(
  "friend_tags",
  {
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    tagId: text("tag_id").notNull().references((): AnySQLiteColumn => tags.id, { onDelete: "cascade" }),
    assignedAt: text("assigned_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    primaryKey({ columns: [t.friendId, t.tagId] }),
    index("idx_friend_tags_tag_id").on(t.tagId),
  ],
);

export const friends = sqliteTable(
  "friends",
  {
    id: text("id").primaryKey(),
    lineUserId: text("line_user_id").notNull().unique(),
    displayName: text("display_name"),
    pictureUrl: text("picture_url"),
    statusMessage: text("status_message"),
    isFollowing: integer("is_following").notNull().default(1),
    userId: text("user_id"),
    igIgsid: text("ig_igsid"),
    score: integer("score").notNull().default(0),
    lastRefCode: text("last_ref_code"),
    lastRefAt: text("last_ref_at"),
    firstFollowedAt: text("first_followed_at"),
    currentFollowStartedAt: text("current_follow_started_at"),
    lastFollowedAt: text("last_followed_at"),
    lastUnfollowedAt: text("last_unfollowed_at"),
    unfollowCount: integer("unfollow_count").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    refCode: text("ref_code"),
    metadata: text("metadata").notNull().default("{}"),
    lineAccountId: text("line_account_id").references((): AnySQLiteColumn => lineAccounts.id),
    firstTrackedLinkId: text("first_tracked_link_id").references((): AnySQLiteColumn => trackedLinks.id, { onDelete: "set null" }),
  },
  (t) => [
    index("idx_friends_user_id").on(t.userId),
    index("idx_friends_line_user_id").on(t.lineUserId),
    index("idx_friends_ig_igsid").on(t.igIgsid),
    index("idx_friends_follow_tenure").on(t.isFollowing, t.currentFollowStartedAt),
  ],
);

export const googleCalendarConnections = sqliteTable(
  "google_calendar_connections",
  {
    id: text("id").primaryKey(),
    calendarId: text("calendar_id").notNull(),
    lineAccountId: text("line_account_id"),
    staffId: text("staff_id"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    apiKey: text("api_key"),
    authType: text("auth_type").notNull().default("api_key"),
    isActive: integer("is_active").notNull().default(1),
    lastVerifiedAt: text("last_verified_at"),
    lastError: text("last_error"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    uniqueIndex("uq_google_calendar_connections_active_staff").on(t.staffId).where(sql`staff_id IS NOT NULL AND is_active = 1`),
    index("idx_google_calendar_connections_staff").on(t.lineAccountId, t.staffId, t.isActive),
  ],
);

export const incomingWebhooks = sqliteTable("incoming_webhooks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  sourceType: text("source_type").notNull().default("custom"),
  secret: text("secret"),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

// `/api/webhooks/incoming/:id/receive` のために足した表。
// 本文だけに署名する古い送り手の要求を、署名の値で 24 時間覚えて再送を弾く。received_at は jstNow() の形（JST、+09:00 付き）
export const incomingWebhookReplays = sqliteTable(
  "incoming_webhook_replays",
  {
    signature: text("signature").primaryKey(),
    incomingWebhookId: text("incoming_webhook_id").notNull(),
    receivedAt: text("received_at").notNull(),
  },
  (t) => [
    index("idx_incoming_webhook_replays_received_at").on(t.receivedAt),
  ],
);

// `POST /webhook` のために足した表。LINE の webhookEventId を 7 日覚えて重複を除く。
// received_at は jstNow() の形（JST、+09:00 付き）
export const lineWebhookEvents = sqliteTable(
  "line_webhook_events",
  {
    eventId: text("event_id").primaryKey(),
    lineAccountId: text("line_account_id"),
    receivedAt: text("received_at").notNull(),
  },
  (t) => [
    index("idx_line_webhook_events_received_at").on(t.receivedAt),
  ],
);

export const lineAccounts = sqliteTable(
  "line_accounts",
  {
    id: text("id").primaryKey(),
    channelId: text("channel_id").notNull().unique(),
    name: text("name").notNull(),
    channelAccessToken: text("channel_access_token").notNull(),
    channelSecret: text("channel_secret").notNull(),
    isActive: integer("is_active").notNull().default(1),
    country: text("country"),
    role: text("role"),
    displayOrder: integer("display_order").notNull().default(0),
    ogSiteName: text("og_site_name"),
    ogDefaultImageUrl: text("og_default_image_url"),
    ogDefaultDescription: text("og_default_description"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    loginChannelId: text("login_channel_id"),
    loginChannelSecret: text("login_channel_secret"),
    liffId: text("liff_id"),
    tokenExpiresAt: text("token_expires_at"),
  },
  (t) => [
    index("idx_line_accounts_display_order").on(t.displayOrder, t.createdAt),
  ],
);

export const linkClicks = sqliteTable(
  "link_clicks",
  {
    id: text("id").primaryKey(),
    trackedLinkId: text("tracked_link_id").notNull().references((): AnySQLiteColumn => trackedLinks.id, { onDelete: "cascade" }),
    friendId: text("friend_id").references((): AnySQLiteColumn => friends.id, { onDelete: "set null" }),
    clickedAt: text("clicked_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_link_clicks_link").on(t.trackedLinkId),
    index("idx_link_clicks_friend").on(t.friendId),
  ],
);

export const mediaInquiries = sqliteTable(
  "media_inquiries",
  {
    id: text("id").primaryKey(),
    inquiryType: text("inquiry_type").notNull(),
    companyName: text("company_name").notNull(),
    contactName: text("contact_name").notNull(),
    department: text("department"),
    position: text("position"),
    decisionRole: text("decision_role"),
    email: text("email").notNull(),
    phone: text("phone"),
    companySize: text("company_size"),
    currentTools: text("current_tools"),
    lineFriendCount: text("line_friend_count"),
    budget: text("budget"),
    timeframe: text("timeframe"),
    challenge: text("challenge").notNull(),
    desiredOutcome: text("desired_outcome"),
    preferredContact: text("preferred_contact"),
    sourceArticle: text("source_article"),
    sourceUrl: text("source_url"),
    referrer: text("referrer"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    country: text("country"),
    cfRay: text("cf_ray"),
    mailStatus: text("mail_status").notNull().default("pending"),
    mailError: text("mail_error"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_media_inquiries_mail_status").on(t.mailStatus, t.createdAt),
    index("idx_media_inquiries_created").on(t.createdAt),
  ],
);

export const meetConsultationReminders = sqliteTable(
  "meet_consultation_reminders",
  {
    id: text("id").primaryKey(),
    consultationId: text("consultation_id").notNull().references((): AnySQLiteColumn => meetConsultations.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["day_before", "hour_before"] }).notNull(),
    scheduledAt: text("scheduled_at").notNull(),
    status: text("status", { enum: ["pending", "failed", "sent", "cancelled"] }).notNull().default("pending"),
    retryCount: integer("retry_count").notNull().default(0),
    sentAt: text("sent_at"),
    lastError: text("last_error"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_meet_consultation_reminders_due").on(t.status, t.scheduledAt),
    unique("meet_consultation_reminders_consultation_id_kind_unique").on(t.consultationId, t.kind),
  ],
);

export const meetConsultations = sqliteTable(
  "meet_consultations",
  {
    id: text("id").primaryKey(),
    externalEventId: text("external_event_id").notNull().unique(),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    meetUrl: text("meet_url").notNull(),
    status: text("status", { enum: ["confirmed", "cancelled", "completed"] }).notNull().default("confirmed"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_meet_consultations_start").on(t.status, t.startsAt),
    index("idx_meet_consultations_friend").on(t.friendId),
  ],
);

export const menus = sqliteTable(
  "menus",
  {
    id: text("id").primaryKey(),
    lineAccountId: text("line_account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id),
    name: text("name").notNull(),
    categoryLabel: text("category_label"),
    description: text("description"),
    durationMinutes: integer("duration_minutes").notNull(),
    bufferAfterMinutes: integer("buffer_after_minutes").notNull().default(0),
    basePrice: integer("base_price").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: integer("is_active").notNull().default(1),
    deletedAt: text("deleted_at"),
    autoTagId: text("auto_tag_id").references((): AnySQLiteColumn => tags.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_menus_account_sort").on(t.lineAccountId, t.sortOrder),
  ],
);

export const messageTemplates = sqliteTable("message_templates", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  messageType: text("message_type", { enum: ["text", "flex"] }).notNull(),
  messageContent: text("message_content").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
});

export const messagesLog = sqliteTable(
  "messages_log",
  {
    id: text("id").primaryKey(),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    direction: text("direction", { enum: ["incoming", "outgoing"] }).notNull(),
    messageType: text("message_type").notNull(),
    content: text("content").notNull(),
    broadcastId: text("broadcast_id").references((): AnySQLiteColumn => broadcasts.id, { onDelete: "set null" }),
    scenarioStepId: text("scenario_step_id").references((): AnySQLiteColumn => scenarioSteps.id, { onDelete: "set null" }),
    templateIdAtSend: text("template_id_at_send"),
    deliveryType: text("delivery_type", { enum: ["push", "reply", "test"] }),
    source: text("source"),
    lineAccountId: text("line_account_id"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_messages_log_friend_source").on(t.friendId, t.source),
    index("idx_messages_log_friend_id").on(t.friendId),
    index("idx_messages_log_friend_direction_created").on(t.friendId, t.direction, t.createdAt),
    index("idx_messages_log_created_at").on(t.createdAt),
    index("idx_messages_log_broadcast_id").on(t.broadcastId),
  ],
);

export const mileageEventQueue = sqliteTable(
  "mileage_event_queue",
  {
    engagementEventId: text("engagement_event_id").primaryKey().references((): AnySQLiteColumn => engagementEvents.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "processing", "processed", "failed"] }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: text("available_at").notNull(),
    processingStartedAt: text("processing_started_at"),
    processedAt: text("processed_at"),
    lastError: text("last_error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_mileage_event_queue_due").on(t.status, t.availableAt, t.createdAt),
  ],
);

export const mileageLedger = sqliteTable(
  "mileage_ledger",
  {
    id: text("id").primaryKey(),
    programId: text("program_id").notNull().references((): AnySQLiteColumn => mileagePrograms.id),
    beneficiaryUserId: text("beneficiary_user_id").references((): AnySQLiteColumn => users.id),
    beneficiaryFriendId: text("beneficiary_friend_id").references((): AnySQLiteColumn => friends.id),
    engagementEventId: text("engagement_event_id").references((): AnySQLiteColumn => engagementEvents.id),
    mileageRuleId: text("mileage_rule_id").references((): AnySQLiteColumn => mileageRules.id),
    entryType: text("entry_type", { enum: ["grant", "reversal", "spend", "expiration", "adjustment"] }).notNull(),
    status: text("status", { enum: ["pending", "available", "void"] }).notNull().default("available"),
    amount: integer("amount").notNull(),
    reason: text("reason").notNull(),
    source: text("source").notNull(),
    sourceEventId: text("source_event_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    reversesEntryId: text("reverses_entry_id").references((): AnySQLiteColumn => mileageLedger.id),
    metadata: text("metadata"),
    occurredAt: text("occurred_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_mileage_ledger_user").on(t.programId, t.beneficiaryUserId, t.status, t.occurredAt),
    index("idx_mileage_ledger_source").on(t.programId, t.source, t.sourceEventId),
    index("idx_mileage_ledger_rule").on(t.programId, t.mileageRuleId, t.occurredAt),
    uniqueIndex("idx_mileage_ledger_one_reversal").on(t.reversesEntryId).where(sql`reverses_entry_id IS NOT NULL`),
    index("idx_mileage_ledger_friend").on(t.programId, t.beneficiaryFriendId, t.status, t.occurredAt),
    unique("mileage_ledger_program_id_idempotency_key_unique").on(t.programId, t.idempotencyKey),
  ],
);

export const mileagePrograms = sqliteTable("mileage_programs", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  status: text("status", { enum: ["active", "paused", "archived"] }).notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const mileageRules = sqliteTable(
  "mileage_rules",
  {
    id: text("id").primaryKey(),
    programId: text("program_id").notNull().references((): AnySQLiteColumn => mileagePrograms.id),
    name: text("name").notNull(),
    eventType: text("event_type").notNull(),
    source: text("source"),
    amount: integer("amount").notNull(),
    initialStatus: text("initial_status", { enum: ["pending", "available"] }).notNull().default("available"),
    conditions: text("conditions"),
    isActive: integer("is_active").notNull().default(1),
    validFrom: text("valid_from"),
    validUntil: text("valid_until"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_mileage_rules_match").on(t.programId, t.eventType, t.source, t.isActive),
  ],
);

export const notificationRules = sqliteTable("notification_rules", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  eventType: text("event_type").notNull(),
  conditions: text("conditions").notNull().default("{}"),
  channels: text("channels").notNull().default("[\"webhook\"]"),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  lineAccountId: text("line_account_id"),
});

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    ruleId: text("rule_id").references((): AnySQLiteColumn => notificationRules.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    channel: text("channel").notNull(),
    status: text("status", { enum: ["pending", "sent", "failed"] }).notNull().default("pending"),
    metadata: text("metadata"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    lineAccountId: text("line_account_id"),
  },
  (t) => [
    index("idx_notifications_status").on(t.status),
    index("idx_notifications_event_account").on(t.eventType, t.lineAccountId, t.createdAt),
    index("idx_notifications_created").on(t.createdAt),
  ],
);

export const operators = sqliteTable("operators", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  role: text("role", { enum: ["admin", "operator"] }).notNull().default("operator"),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

export const outgoingWebhooks = sqliteTable("outgoing_webhooks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  eventTypes: text("event_types").notNull().default("[]"),
  secret: text("secret"),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

export const poolAccounts = sqliteTable(
  "pool_accounts",
  {
    id: text("id").primaryKey(),
    poolId: text("pool_id").notNull().references((): AnySQLiteColumn => trafficPools.id, { onDelete: "cascade" }),
    lineAccountId: text("line_account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id, { onDelete: "cascade" }),
    isActive: integer("is_active").notNull().default(1),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    unique("pool_accounts_pool_id_line_account_id_unique").on(t.poolId, t.lineAccountId),
  ],
);

export const refTracking = sqliteTable(
  "ref_tracking",
  {
    id: text("id").primaryKey(),
    refCode: text("ref_code").notNull(),
    friendId: text("friend_id").references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    entryRouteId: text("entry_route_id").references((): AnySQLiteColumn => entryRoutes.id, { onDelete: "set null" }),
    sourceUrl: text("source_url"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    fbclid: text("fbclid"),
    gclid: text("gclid"),
    twclid: text("twclid"),
    ttclid: text("ttclid"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    userAgent: text("user_agent"),
    ipAddress: text("ip_address"),
  },
  (t) => [
    index("idx_ref_tracking_ref_created").on(t.refCode, t.createdAt),
    index("idx_ref_tracking_ref").on(t.refCode),
    index("idx_ref_tracking_friend_created").on(t.friendId, t.createdAt),
    index("idx_ref_tracking_friend").on(t.friendId),
  ],
);

export const reminderSteps = sqliteTable(
  "reminder_steps",
  {
    id: text("id").primaryKey(),
    reminderId: text("reminder_id").notNull().references((): AnySQLiteColumn => reminders.id, { onDelete: "cascade" }),
    offsetMinutes: integer("offset_minutes").notNull(),
    messageType: text("message_type", { enum: ["text", "image", "flex"] }).notNull(),
    messageContent: text("message_content").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_reminder_steps_reminder").on(t.reminderId),
  ],
);

export const reminders = sqliteTable("reminders", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  lineAccountId: text("line_account_id"),
});

export const richMenuAreas = sqliteTable(
  "rich_menu_areas",
  {
    id: text("id").primaryKey(),
    pageId: text("page_id").notNull().references((): AnySQLiteColumn => richMenuPages.id, { onDelete: "cascade" }),
    boundsX: integer("bounds_x").notNull(),
    boundsY: integer("bounds_y").notNull(),
    boundsWidth: integer("bounds_width").notNull(),
    boundsHeight: integer("bounds_height").notNull(),
    actionType: text("action_type", { enum: ["uri", "message", "postback", "richmenuswitch"] }).notNull(),
    actionData: text("action_data").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_rich_menu_areas_page").on(t.pageId),
  ],
);

export const richMenuGroups = sqliteTable(
  "rich_menu_groups",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    chatBarText: text("chat_bar_text").notNull(),
    size: text("size", { enum: ["large", "compact"] }).notNull(),
    defaultPageId: text("default_page_id"),
    isDefaultForAll: integer("is_default_for_all").notNull().default(0),
    selected: integer("selected").notNull().default(0),
    status: text("status", { enum: ["draft", "published"] }).notNull().default("draft"),
    publishingAt: text("publishing_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_rich_menu_groups_account").on(t.accountId, t.status),
  ],
);

export const richMenuPages = sqliteTable(
  "rich_menu_pages",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id").notNull().references((): AnySQLiteColumn => richMenuGroups.id, { onDelete: "cascade" }),
    orderIndex: integer("order_index").notNull(),
    name: text("name").notNull(),
    aliasId: text("alias_id").notNull(),
    lineRichmenuId: text("line_richmenu_id"),
    imageR2Key: text("image_r2_key"),
    imageContentType: text("image_content_type"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_rich_menu_pages_group").on(t.groupId, t.orderIndex),
    unique("rich_menu_pages_group_id_order_index_unique").on(t.groupId, t.orderIndex),
  ],
);

export const scenarioSteps = sqliteTable(
  "scenario_steps",
  {
    id: text("id").primaryKey(),
    scenarioId: text("scenario_id").notNull().references((): AnySQLiteColumn => scenarios.id, { onDelete: "cascade" }),
    stepOrder: integer("step_order").notNull(),
    delayMinutes: integer("delay_minutes").notNull().default(0),
    messageType: text("message_type", { enum: ["text", "image", "flex"] }).notNull(),
    messageContent: text("message_content").notNull(),
    offsetDays: integer("offset_days"),
    offsetMinutes: integer("offset_minutes"),
    deliveryTime: text("delivery_time"),
    templateId: text("template_id").references((): AnySQLiteColumn => templates.id, { onDelete: "set null" }),
    onReachTagId: text("on_reach_tag_id").references((): AnySQLiteColumn => tags.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    conditionType: text("condition_type"),
    conditionValue: text("condition_value"),
    nextStepOnFalse: integer("next_step_on_false"),
  },
  (t) => [
    index("idx_scenario_steps_scenario_id").on(t.scenarioId),
    unique("scenario_steps_scenario_id_step_order_unique").on(t.scenarioId, t.stepOrder),
  ],
);

export const scenarios = sqliteTable("scenarios", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  triggerType: text("trigger_type", { enum: ["friend_add", "tag_added", "manual"] }).notNull(),
  triggerTagId: text("trigger_tag_id").references((): AnySQLiteColumn => tags.id, { onDelete: "set null" }),
  isActive: integer("is_active").notNull().default(1),
  deliveryMode: text("delivery_mode", { enum: ["relative", "elapsed", "absolute_time"] }).notNull().default("relative"),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  lineAccountId: text("line_account_id"),
});

export const scoringRules = sqliteTable("scoring_rules", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  eventType: text("event_type").notNull(),
  scoreValue: integer("score_value").notNull(),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

export const ssoJti = sqliteTable(
  "sso_jti",
  {
    jti: text("jti").primaryKey(),
    exp: integer("exp").notNull(),
  },
  (t) => [
    index("idx_sso_jti_exp").on(t.exp),
  ],
);

export const staff = sqliteTable(
  "staff",
  {
    id: text("id").primaryKey(),
    lineAccountId: text("line_account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id),
    name: text("name").notNull(),
    displayName: text("display_name").notNull(),
    role: text("role"),
    profileImageUrl: text("profile_image_url"),
    bio: text("bio"),
    sortOrder: integer("sort_order").notNull().default(0),
    isDesignationOptional: integer("is_designation_optional").notNull().default(0),
    isActive: integer("is_active").notNull().default(1),
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_staff_account_sort").on(t.lineAccountId, t.sortOrder),
  ],
);

export const staffAvailabilityRules = sqliteTable(
  "staff_availability_rules",
  {
    id: text("id").primaryKey(),
    staffId: text("staff_id").notNull().references((): AnySQLiteColumn => staff.id),
    weekday: integer("weekday").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    isActive: integer("is_active").notNull().default(1),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_staff_availability_rules_staff").on(t.staffId, t.weekday, t.isActive),
    unique("staff_availability_rules_staff_id_weekday_unique").on(t.staffId, t.weekday),
  ],
);

export const staffMembers = sqliteTable(
  "staff_members",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email"),
    role: text("role", { enum: ["owner", "admin", "staff"] }).notNull(),
    apiKey: text("api_key").notNull().unique(),
    isActive: integer("is_active").notNull().default(1),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_staff_members_role").on(t.role),
    uniqueIndex("idx_staff_members_api_key").on(t.apiKey),
  ],
);

export const staffMenus = sqliteTable(
  "staff_menus",
  {
    staffId: text("staff_id").notNull().references((): AnySQLiteColumn => staff.id),
    menuId: text("menu_id").notNull().references((): AnySQLiteColumn => menus.id),
    isOffered: integer("is_offered").notNull().default(1),
    overrideDurationMinutes: integer("override_duration_minutes"),
    overridePrice: integer("override_price"),
  },
  (t) => [
    primaryKey({ columns: [t.staffId, t.menuId] }),
  ],
);

export const staffShifts = sqliteTable(
  "staff_shifts",
  {
    id: text("id").primaryKey(),
    staffId: text("staff_id").notNull().references((): AnySQLiteColumn => staff.id),
    workDate: text("work_date").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_shifts_staff_date").on(t.staffId, t.workDate),
    unique("staff_shifts_staff_id_work_date_unique").on(t.staffId, t.workDate),
  ],
);

export const stripeEvents = sqliteTable(
  "stripe_events",
  {
    id: text("id").primaryKey(),
    stripeEventId: text("stripe_event_id").notNull().unique(),
    eventType: text("event_type").notNull(),
    friendId: text("friend_id").references((): AnySQLiteColumn => friends.id, { onDelete: "set null" }),
    amount: real("amount"),
    currency: text("currency"),
    metadata: text("metadata"),
    processedAt: text("processed_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_stripe_events_type").on(t.eventType),
    index("idx_stripe_events_friend").on(t.friendId),
  ],
);

export const tags = sqliteTable("tags", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  color: text("color").notNull().default("#3B82F6"),
  mileageReward: integer("mileage_reward").notNull().default(0),
  referralMileageReward: integer("referral_mileage_reward").notNull().default(0),
  mileageMultiplierBps: integer("mileage_multiplier_bps"),
  mileageMultiplierPriority: integer("mileage_multiplier_priority").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
});

export const templates = sqliteTable(
  "templates",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    category: text("category").notNull().default("general"),
    messageType: text("message_type", { enum: ["text", "image", "flex", "carousel"] }).notNull(),
    messageContent: text("message_content").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_templates_category").on(t.category),
  ],
);

export const trackedLinks = sqliteTable(
  "tracked_links",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    originalUrl: text("original_url").notNull(),
    tagId: text("tag_id").references((): AnySQLiteColumn => tags.id, { onDelete: "set null" }),
    scenarioId: text("scenario_id").references((): AnySQLiteColumn => scenarios.id, { onDelete: "set null" }),
    isActive: integer("is_active").notNull().default(1),
    clickCount: integer("click_count").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
    introTemplateId: text("intro_template_id").references((): AnySQLiteColumn => messageTemplates.id, { onDelete: "set null" }),
    rewardTemplateId: text("reward_template_id").references((): AnySQLiteColumn => messageTemplates.id, { onDelete: "set null" }),
    ogTitle: text("og_title"),
    ogDescription: text("og_description"),
    ogImageUrl: text("og_image_url"),
    lineAccountId: text("line_account_id").references((): AnySQLiteColumn => lineAccounts.id, { onDelete: "set null" }),
    shortCode: text("short_code"),
    dedupKey: text("dedup_key"),
  },
  (t) => [
    uniqueIndex("idx_tracked_links_short_code").on(t.shortCode).where(sql`short_code IS NOT NULL`),
    uniqueIndex("idx_tracked_links_dedup_key").on(t.dedupKey).where(sql`dedup_key IS NOT NULL`),
  ],
);

export const trafficPools = sqliteTable("traffic_pools", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  activeAccountId: text("active_account_id").notNull().references((): AnySQLiteColumn => lineAccounts.id),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email"),
    phone: text("phone"),
    externalId: text("external_id"),
    displayName: text("display_name"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours'))`),
  },
  (t) => [
    index("idx_users_phone").on(t.phone),
    index("idx_users_external_id").on(t.externalId),
    index("idx_users_email").on(t.email),
  ],
);

export const webinarComments = sqliteTable(
  "webinar_comments",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    atSeconds: integer("at_seconds").notNull(),
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_webinar_comments_webinar").on(t.webinarId, t.atSeconds),
  ],
);

export const webinarCtas = sqliteTable(
  "webinar_ctas",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    atSeconds: integer("at_seconds").notNull(),
    kind: text("kind", { enum: ["form", "url"] }).notNull(),
    title: text("title").notNull(),
    body: text("body"),
    buttonLabel: text("button_label").notNull(),
    autoOpen: integer("auto_open").notNull().default(0),
    formId: text("form_id").references((): AnySQLiteColumn => forms.id),
    url: text("url"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_webinar_ctas_webinar").on(t.webinarId, t.atSeconds),
  ],
);

export const webinarFollowupConfigs = sqliteTable("webinar_followup_configs", {
  webinarId: text("webinar_id").primaryKey().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
  enabledAt: text("enabled_at").notNull(),
  firstDelayMinutes: integer("first_delay_minutes").notNull().default(30),
  secondDelayMinutes: integer("second_delay_minutes").notNull().default(1440),
  isActive: integer("is_active").notNull().default(1),
  stageEnabledAt: text("stage_enabled_at"),
  pickerDelayMinutes: integer("picker_delay_minutes").notNull().default(30),
  noShowDelayMinutes: integer("no_show_delay_minutes").notNull().default(30),
  bookingDelayMinutes: integer("booking_delay_minutes").notNull().default(30),
  bookingSecondDelayMinutes: integer("booking_second_delay_minutes").notNull().default(1440),
  bookingMenuId: text("booking_menu_id"),
  bookingUrl: text("booking_url"),
});

export const webinarFollowups = sqliteTable(
  "webinar_followups",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["after_30m", "after_24h"] }).notNull(),
    retryKey: text("retry_key").notNull(),
    status: text("status", { enum: ["pending", "sent", "failed"] }).notNull().default("pending"),
    sentAt: text("sent_at"),
    lastError: text("last_error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_webinar_followups_status").on(t.status, t.updatedAt),
    unique("webinar_followups_webinar_id_friend_id_kind_unique").on(t.webinarId, t.friendId, t.kind),
  ],
);

export const webinarFunnelEvents = sqliteTable(
  "webinar_funnel_events",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    sessionStartAt: integer("session_start_at").notNull(),
    eventType: text("event_type", { enum: ["cta_impression", "cta_click", "form_open", "form_start", "field_complete", "submit_attempt", "submit_success", "submit_error"] }).notNull(),
    ctaId: text("cta_id").notNull().default(""),
    formId: text("form_id").notNull().default(""),
    fieldName: text("field_name").notNull().default(""),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_webinar_funnel_events_webinar_created").on(t.webinarId, t.createdAt),
    uniqueIndex("idx_webinar_funnel_events_unique").on(t.webinarId, t.friendId, t.sessionStartAt, t.eventType, t.ctaId, t.formId, t.fieldName),
  ],
);

export const webinarJourneyFollowups = sqliteTable(
  "webinar_journey_followups",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["picker_no_registration", "registered_no_show", "submitted_no_booking_30m", "submitted_no_booking_24h"] }).notNull(),
    retryKey: text("retry_key").notNull(),
    status: text("status", { enum: ["pending", "sent", "failed", "skipped"] }).notNull().default("pending"),
    sentAt: text("sent_at"),
    lastError: text("last_error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_webinar_journey_followups_status").on(t.status, t.updatedAt),
    unique("webinar_journey_followups_webinar_id_friend_id_kind_unique").on(t.webinarId, t.friendId, t.kind),
  ],
);

export const webinarPickerOpens = sqliteTable(
  "webinar_picker_opens",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id, { onDelete: "cascade" }),
    openedAt: text("opened_at").notNull(),
  },
  (t) => [
    index("idx_webinar_picker_opens_opened").on(t.webinarId, t.openedAt),
    unique("webinar_picker_opens_webinar_id_friend_id_unique").on(t.webinarId, t.friendId),
  ],
);

export const webinarRegistrations = sqliteTable(
  "webinar_registrations",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id),
    sessionStartAt: integer("session_start_at").notNull(),
    notifiedAt: text("notified_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_webinar_regs_friend").on(t.webinarId, t.friendId),
    index("idx_webinar_regs_due").on(t.notifiedAt, t.sessionStartAt),
    unique("webinar_registrations_webinar_id_friend_id_session_start_at_unique").on(t.webinarId, t.friendId, t.sessionStartAt),
  ],
);

export const webinarUserComments = sqliteTable(
  "webinar_user_comments",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id),
    sessionStartAt: integer("session_start_at").notNull(),
    atSeconds: integer("at_seconds").notNull(),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("idx_webinar_user_comments_webinar").on(t.webinarId, t.createdAt),
  ],
);

export const webinarViewers = sqliteTable(
  "webinar_viewers",
  {
    id: text("id").primaryKey(),
    webinarId: text("webinar_id").notNull().references((): AnySQLiteColumn => webinars.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull().references((): AnySQLiteColumn => friends.id),
    sessionStartAt: integer("session_start_at").notNull(),
    joinedAt: text("joined_at").notNull(),
    lastPositionSeconds: integer("last_position_seconds").notNull().default(0),
    ctaClickedAt: text("cta_clicked_at"),
  },
  (t) => [
    index("idx_webinar_viewers_webinar").on(t.webinarId, t.sessionStartAt),
    unique("webinar_viewers_webinar_id_friend_id_session_start_at_unique").on(t.webinarId, t.friendId, t.sessionStartAt),
  ],
);

export const webinars = sqliteTable("webinars", {
  id: text("id").primaryKey(),
  accountId: text("account_id").references((): AnySQLiteColumn => lineAccounts.id),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  status: text("status", { enum: ["draft", "active", "archived"] }).notNull().default("draft"),
  videoPrefix: text("video_prefix"),
  durationSeconds: integer("duration_seconds").notNull().default(0),
  scheduleJson: text("schedule_json").notNull().default("[]"),
  ctaJson: text("cta_json"),
  tagOnAttend: text("tag_on_attend"),
  tagOnCtaClick: text("tag_on_cta_click"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

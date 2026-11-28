CREATE TABLE `incoming_webhook_replays` (
	`signature` text PRIMARY KEY NOT NULL,
	`incoming_webhook_id` text NOT NULL,
	`received_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_incoming_webhook_replays_received_at` ON `incoming_webhook_replays` (`received_at`);--> statement-breakpoint
CREATE TABLE `line_webhook_events` (
	`event_id` text PRIMARY KEY NOT NULL,
	`line_account_id` text,
	`received_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_line_webhook_events_received_at` ON `line_webhook_events` (`received_at`);
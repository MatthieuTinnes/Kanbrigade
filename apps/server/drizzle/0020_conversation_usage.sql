CREATE TABLE `conversation_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`conversation_id` text NOT NULL,
	`project_id` text NOT NULL,
	`agent` text NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cache_read_tokens` integer,
	`cache_write_tokens` integer,
	`thought_tokens` integer,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conversation_usage_project_idx` ON `conversation_usage` (`project_id`,`at`);--> statement-breakpoint
CREATE INDEX `conversation_usage_conversation_idx` ON `conversation_usage` (`conversation_id`);
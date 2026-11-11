CREATE TABLE `user_settings` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_skills` (
	`user_id` text DEFAULT 'default' NOT NULL,
	`name` text NOT NULL,
	`source` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`user_id`, `name`)
);
--> statement-breakpoint
INSERT INTO `__new_skills`("user_id", "name", "source", "created_at", "updated_at") SELECT 'default', "name", "source", "created_at", "updated_at" FROM `skills`;--> statement-breakpoint
DROP TABLE `skills`;--> statement-breakpoint
ALTER TABLE `__new_skills` RENAME TO `skills`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
INSERT INTO `user_settings` (`user_id`, `key`, `value`) SELECT 'default', `key`, `value` FROM `settings` WHERE `key` NOT IN ('parallelism', 'ciPollMinutes', 'publicUrl', 'githubToken', 'gitlabUrl', 'gitlabToken');--> statement-breakpoint
DELETE FROM `settings` WHERE `key` NOT IN ('parallelism', 'ciPollMinutes', 'publicUrl', 'githubToken', 'gitlabUrl', 'gitlabToken');

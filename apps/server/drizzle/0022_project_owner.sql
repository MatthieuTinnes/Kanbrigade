ALTER TABLE `projects` ADD `user_id` text DEFAULT 'default' NOT NULL;--> statement-breakpoint
CREATE INDEX `projects_user_idx` ON `projects` (`user_id`);
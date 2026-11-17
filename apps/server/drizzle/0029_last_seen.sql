ALTER TABLE `users` ADD `last_seen_at` text;--> statement-breakpoint
UPDATE `users` SET `last_seen_at` = `last_login_at`;

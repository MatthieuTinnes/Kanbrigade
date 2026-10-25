CREATE TABLE `dev_apks` (
	`project_id` text NOT NULL,
	`ticket_id` integer NOT NULL,
	`token` text NOT NULL,
	`file_name` text NOT NULL,
	`size` integer NOT NULL,
	`sha` text NOT NULL,
	`file` text NOT NULL,
	`ready_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `ticket_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dev_apks_token_idx` ON `dev_apks` (`token`);
CREATE TABLE `ticket_forge` (
	`project_id` text NOT NULL,
	`ticket_id` integer NOT NULL,
	`url` text NOT NULL,
	`number` integer NOT NULL,
	`state` text NOT NULL,
	`draft` integer DEFAULT false NOT NULL,
	`title` text,
	`head_sha` text,
	`ci` text NOT NULL,
	`checks` text NOT NULL,
	`apk_token` text,
	`apk` text,
	`scanned_artifacts` text NOT NULL,
	`ci_failed_sha` text,
	`error` text,
	`checked_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `ticket_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_forge_apk_token_idx` ON `ticket_forge` (`apk_token`);
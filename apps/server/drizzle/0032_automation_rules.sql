CREATE TABLE `agent_commits` (
	`project_id` text NOT NULL,
	`sha` text NOT NULL,
	`signature` text NOT NULL,
	PRIMARY KEY(`project_id`, `sha`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `automation_executions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`automation_id` text NOT NULL,
	`rule` text NOT NULL,
	`event` text NOT NULL,
	`target` text,
	`state` text NOT NULL,
	`manual` integer DEFAULT false NOT NULL,
	`run_id` text,
	`data` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`finished_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `automation_executions_project_idx` ON `automation_executions` (`project_id`,`state`);--> statement-breakpoint
CREATE INDEX `automation_executions_automation_idx` ON `automation_executions` (`automation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `automation_executions_target_idx` ON `automation_executions` (`project_id`,`target`);--> statement-breakpoint
CREATE TABLE `automation_journal` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`automation_id` text NOT NULL,
	`automation_name` text NOT NULL,
	`execution_id` text,
	`event` text NOT NULL,
	`outcome` text NOT NULL,
	`reason` text,
	`params` text DEFAULT '{}' NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `automation_journal_project_idx` ON `automation_journal` (`project_id`,`id`);--> statement-breakpoint
CREATE INDEX `automation_journal_automation_idx` ON `automation_journal` (`automation_id`,`at`);--> statement-breakpoint
CREATE TABLE `automation_seen` (
	`automation_id` text NOT NULL,
	`key` text NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`automation_id`, `key`),
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `automations` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`rule` text NOT NULL,
	`armed_at` text NOT NULL,
	`primed` integer DEFAULT false NOT NULL,
	`read_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `automations_project_idx` ON `automations` (`project_id`);--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `target` text;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `automation` text;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `start_sha` text;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `report` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `automation_settings` text DEFAULT '{"enabled":true}' NOT NULL;
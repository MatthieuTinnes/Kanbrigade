ALTER TABLE `agent_runs` ADD `effort` text;--> statement-breakpoint
ALTER TABLE `conversations` ADD `effort` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `efforts` text DEFAULT '{}' NOT NULL;
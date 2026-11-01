ALTER TABLE `agent_runs` ADD `input_tokens` integer;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `output_tokens` integer;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `cache_read_tokens` integer;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `cache_write_tokens` integer;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `thought_tokens` integer;
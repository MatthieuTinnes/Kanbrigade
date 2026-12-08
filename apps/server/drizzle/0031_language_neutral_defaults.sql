-- Defaults once stored in French now stay empty, and each interface shows its own text:
-- a conversation with no message yet has no title, and the git language "anglais" (English) is
-- the empty default, which the agents' prompts spell out in their own language.
UPDATE `conversations` SET `title` = '' WHERE `title` = 'Nouvelle discussion';--> statement-breakpoint
UPDATE `user_settings` SET `value` = json_set(`value`, '$.language', '') WHERE `key` = 'git' AND json_extract(`value`, '$.language') = 'anglais';--> statement-breakpoint
UPDATE `settings` SET `value` = json_set(`value`, '$.language', '') WHERE `key` = 'git' AND json_extract(`value`, '$.language') = 'anglais';

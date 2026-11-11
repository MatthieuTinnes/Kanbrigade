-- The forge tokens and the GitLab instance become each user's: the existing ones go to the
-- default user, the single-user mode's.
INSERT INTO `user_settings` (`user_id`, `key`, `value`) SELECT 'default', `key`, `value` FROM `settings` WHERE `key` IN ('githubToken', 'gitlabUrl', 'gitlabToken');--> statement-breakpoint
DELETE FROM `settings` WHERE `key` IN ('githubToken', 'gitlabUrl', 'gitlabToken');

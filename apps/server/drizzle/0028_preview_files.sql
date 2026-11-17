-- Files the preview writes in the worktree (`.env`…): none for the existing projects.
UPDATE `projects` SET `preview` = json_set(`preview`, '$.files', json('[]')) WHERE json_extract(`preview`, '$.files') IS NULL;

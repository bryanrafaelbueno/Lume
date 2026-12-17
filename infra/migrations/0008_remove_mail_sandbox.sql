-- Remove legacy sandbox mail accounts and the sandbox flag; mail accounts are real connections only.
DELETE FROM mail_accounts WHERE sandbox = true;
ALTER TABLE mail_accounts DROP COLUMN IF EXISTS sandbox;

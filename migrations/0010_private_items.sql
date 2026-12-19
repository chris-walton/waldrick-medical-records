-- Private items: a record, document, vitals reading, schedule item or alert can be kept
-- private to the family member it belongs to. Only the people who manage that member
-- see it: the user linked to the member (users.family_member_id) and the member's
-- guardians (member_guardians). Everyone else, admins included, gets a 404, in the app
-- and through the MCP server. Alerts with no family member stay family-wide.
-- A document is also hidden when the record it is attached to is private.
ALTER TABLE records        ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;
ALTER TABLE documents      ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vitals         ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schedule_items ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;
ALTER TABLE alerts         ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;

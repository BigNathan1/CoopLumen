-- Reverses 039_add_member_display_names.sql.
ALTER TABLE members DROP CONSTRAINT IF EXISTS members_display_name_check;
ALTER TABLE members DROP COLUMN IF EXISTS display_name;

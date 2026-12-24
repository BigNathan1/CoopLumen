-- Optional per-community display name for a member, shown in place of the
-- Stellar address. NULL means "no name set": the UI falls back to the address.
-- The check keeps stored names trimmed and length-limited; character-level
-- rules (control characters, address look-alikes) are enforced by the API.
ALTER TABLE members
  ADD COLUMN IF NOT EXISTS display_name TEXT;

ALTER TABLE members
  DROP CONSTRAINT IF EXISTS members_display_name_check;

ALTER TABLE members
  ADD CONSTRAINT members_display_name_check
  CHECK (
    display_name IS NULL
    OR (char_length(display_name) BETWEEN 1 AND 32 AND display_name = BTRIM(display_name))
  );

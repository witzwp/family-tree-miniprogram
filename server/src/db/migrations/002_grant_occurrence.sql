-- Bind each accepted one-send grant to its intended annual occurrence.
ALTER TABLE subscription_grants ADD COLUMN occurrence_date TEXT;
CREATE INDEX IF NOT EXISTS idx_subscription_grant_occurrence
  ON subscription_grants(user_id, member_id, offset_days, occurrence_date, status);

-- Existing grants retain their only linked occurrence; unlinked legacy grants stay unallocated
-- until explicitly reauthorized, never guessed into an arbitrary annual row.
UPDATE subscription_grants SET occurrence_date = (
  SELECT occurrence_date FROM birthday_reminders WHERE birthday_reminders.grant_id = subscription_grants.id
) WHERE occurrence_date IS NULL;

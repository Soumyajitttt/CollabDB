-- Sessions that started before this moment are no longer accepted. NULL: never reset.
ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMPTZ;

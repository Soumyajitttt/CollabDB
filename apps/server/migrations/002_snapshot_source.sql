-- Where a manual snapshot came from: saved by a person, or kept automatically when they restored another version.
ALTER TABLE snapshots ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'restore'));

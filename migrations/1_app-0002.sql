CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL);
CREATE TABLE drafts (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), note_updated_at TEXT, source_id TEXT, mine TEXT NOT NULL, theirs TEXT NOT NULL,
      quoting INTEGER NOT NULL, page TEXT, photo_id TEXT, saved_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      

      CREATE INDEX drafts_user_idx ON drafts(user_id, updated_at);
INSERT INTO _migrations (id,checksum,applied_at) VALUES ('app-0002','ce63c60049f164cc436e236c7448717f09623dc23880ff74a056547b35fdd5b0',CURRENT_TIMESTAMP);

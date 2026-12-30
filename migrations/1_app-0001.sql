CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL);
CREATE TABLE sources (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL,
      url TEXT, cover_id TEXT, finished_at TEXT, used_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      

      CREATE INDEX sources_used_idx ON sources(user_id, used_at);
      

      CREATE TABLE sittings (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), source_id TEXT REFERENCES sources(id), started_at TEXT NOT NULL,
      active_at TEXT NOT NULL, ended_at TEXT, seconds INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      

      CREATE INDEX sittings_active_idx ON sittings(user_id, active_at);
      

      CREATE TABLE page_photos (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), state TEXT NOT NULL, words TEXT, page TEXT, error TEXT,
      read_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      

      CREATE TABLE notes (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), source_id TEXT REFERENCES sources(id), sitting_id TEXT REFERENCES sittings(id),
      position REAL NOT NULL, mine TEXT NOT NULL, theirs TEXT NOT NULL, page TEXT, photo_id TEXT, noted_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      

      CREATE INDEX notes_noted_idx ON notes(user_id, noted_at);
      

      CREATE INDEX notes_source_idx ON notes(source_id, noted_at);
      

      CREATE INDEX notes_sitting_idx ON notes(sitting_id, position);
INSERT INTO _migrations (id,checksum,applied_at) VALUES ('app-0001','f98aa699f8049fbbdf2276c264e2aad212cde9e27eb07ae3dffa868b497fd3c9',CURRENT_TIMESTAMP);

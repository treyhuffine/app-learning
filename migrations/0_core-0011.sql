CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL);
CREATE TABLE photo_parts (photo_id TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, part INTEGER NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(photo_id,owner_id,part));


CREATE INDEX photo_parts_created_idx ON photo_parts(created_at);
INSERT INTO _migrations (id,checksum,applied_at) VALUES ('core-0011','be371aca545ee28e18dea64fa08cbf80a10cd74360fb995325e4b468e19a085a',CURRENT_TIMESTAMP);

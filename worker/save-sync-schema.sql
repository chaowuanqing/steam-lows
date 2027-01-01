-- 云同步存档（已在线执行）
CREATE TABLE IF NOT EXISTS save_sync (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, game_key TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_save_sync_user_game ON save_sync(user_id, game_key);

CREATE TABLE IF NOT EXISTS save_chunks (save_id INTEGER NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (save_id, seq));

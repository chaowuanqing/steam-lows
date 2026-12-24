-- 穗织工坊：等级/丝线 + 好友/私聊（2026-12-22）
-- 已有库迁移（users 表追加）：
-- ALTER TABLE users ADD COLUMN xp INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE users ADD COLUMN xp_open_day TEXT NOT NULL DEFAULT '';
-- ALTER TABLE users ADD COLUMN xp_post_day TEXT NOT NULL DEFAULT '';
-- ALTER TABLE users ADD COLUMN xp_reply_day TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(from_id, to_id)
);

CREATE TABLE IF NOT EXISTS friend_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '[]',
  read_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
-- 已有库迁移（2026-12-22 夜：好友私聊图片/视频/文件）：
-- ALTER TABLE friend_messages ADD COLUMN media TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_friend_requests_to ON friend_requests(to_id, status);
CREATE INDEX IF NOT EXISTS idx_friend_requests_from ON friend_requests(from_id, status);
CREATE TABLE IF NOT EXISTS chat_stickers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, url)
);

CREATE INDEX IF NOT EXISTS idx_friend_messages_pair ON friend_messages(from_id, to_id, id);
CREATE INDEX IF NOT EXISTS idx_friend_messages_to ON friend_messages(to_id, read_at);
CREATE INDEX IF NOT EXISTS idx_chat_stickers_user ON chat_stickers(user_id, id);

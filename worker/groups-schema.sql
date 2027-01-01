-- 穗织工坊：好友群聊（2026-12-29）
-- 2027-01 群聊增强迁移（已在线执行）：
-- ALTER TABLE chat_groups ADD COLUMN notice TEXT NOT NULL DEFAULT '';
-- ALTER TABLE chat_groups ADD COLUMN open_join INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE chat_group_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
-- ALTER TABLE chat_group_members ADD COLUMN muted_until INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS chat_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  notice TEXT NOT NULL DEFAULT '',
  open_join INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS chat_group_members (
  group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'member',
  muted_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS chat_group_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  from_id INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_group_members_user ON chat_group_members(user_id, group_id);
CREATE INDEX IF NOT EXISTS idx_chat_group_messages_group ON chat_group_messages(group_id, id);

ALTER TABLE chat_groups ADD COLUMN avatar TEXT;

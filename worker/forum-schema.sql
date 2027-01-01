-- 穗织工坊论坛 D1 表结构（2026-12-21）
-- 用户表追加字段（首次迁移时用 ALTER TABLE，新建库可直接写在 users 定义里）
-- ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
-- ALTER TABLE users ADD COLUMN muted_until INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE users ADD COLUMN banned_until INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE users ADD COLUMN warn_count INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE users ADD COLUMN avatar_pending TEXT;
-- ALTER TABLE users ADD COLUMN pending_name TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS forum_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'chat',
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'published',
  mod_flags TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS forum_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'published',
  mod_flags TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  reply_to_id INTEGER NOT NULL DEFAULT 0,
  reply_to_name TEXT NOT NULL DEFAULT '',
  reply_to_snippet TEXT NOT NULL DEFAULT ''
);
-- 已有库迁移（2026-12-22 楼中楼回复）：
-- ALTER TABLE forum_replies ADD COLUMN reply_to_id INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE forum_replies ADD COLUMN reply_to_name TEXT NOT NULL DEFAULT '';
-- ALTER TABLE forum_replies ADD COLUMN reply_to_snippet TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS forum_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'block',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS forum_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reporter_id INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  UNIQUE(target_type, target_id, reporter_id)
);

CREATE TABLE IF NOT EXISTS forum_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS forum_media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  path TEXT NOT NULL UNIQUE,
  hash TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_forum_posts_status ON forum_posts(status, created_at);
CREATE INDEX IF NOT EXISTS idx_forum_replies_post ON forum_replies(post_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_forum_reports_target ON forum_reports(target_type, target_id, status);

-- 2027-01 论坛增强（已在线执行）：
CREATE TABLE IF NOT EXISTS forum_post_favs (post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id));
CREATE TABLE IF NOT EXISTS forum_post_follows (post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id));

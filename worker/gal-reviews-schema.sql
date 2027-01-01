-- 穗织工坊：Galgame 评分与通关感想（所有人可见）
CREATE TABLE IF NOT EXISTS gal_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  vn_id TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  anon INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, vn_id)
);

CREATE INDEX IF NOT EXISTS idx_gal_reviews_vn ON gal_reviews(vn_id, updated_at);

-- 角色生日：中文名缓存（VNDB 只有英文/日文原名，中文名用翻译缓存一次）
CREATE TABLE IF NOT EXISTS gal_char_names (
  char_id TEXT PRIMARY KEY,
  zh TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

-- 2027-01 评价点赞（已在线执行）：
CREATE TABLE IF NOT EXISTS gal_review_likes (review_id INTEGER NOT NULL, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (review_id, user_id));

-- 感想回复（已在线执行）：
CREATE TABLE IF NOT EXISTS gal_review_replies (id INTEGER PRIMARY KEY AUTOINCREMENT, review_id INTEGER NOT NULL, user_id INTEGER NOT NULL, content TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);

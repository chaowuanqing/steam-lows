-- 穗织工坊：Galgame 评分与通关感想（所有人可见）
CREATE TABLE IF NOT EXISTS gal_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  vn_id TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, vn_id)
);

CREATE INDEX IF NOT EXISTS idx_gal_reviews_vn ON gal_reviews(vn_id, updated_at);

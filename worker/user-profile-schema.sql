-- 穗织工坊：用户主页 / 点赞 / 评价匿名（2026-12-29）
-- 已有库需要先执行（worker 部署前）：
-- ALTER TABLE users ADD COLUMN show_posts INTEGER NOT NULL DEFAULT 1;
-- ALTER TABLE users ADD COLUMN show_likes INTEGER NOT NULL DEFAULT 1;
-- ALTER TABLE users ADD COLUMN show_comments INTEGER NOT NULL DEFAULT 1;
-- ALTER TABLE users ADD COLUMN show_works INTEGER NOT NULL DEFAULT 1;
-- ALTER TABLE gal_reviews ADD COLUMN anon INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS forum_post_likes (
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_forum_post_likes_user ON forum_post_likes(user_id, created_at);

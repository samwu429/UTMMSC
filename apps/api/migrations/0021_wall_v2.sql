-- 表白墙 v2: one wall for everything. Posts gain a category and a kind (validated in shared code, so a new category
-- needs no rebuild), signed or anonymous identity, a title, structured details, images, and the 最新 order, 擦亮,
-- 已出 / 已找到 and expiry. Every reason a post waits for review gets its own row. Uploaded JPEGs are recorded until
-- they join a post. wall_posts is the parent of six tables (ON DELETE CASCADE), so it only ever gets additive changes;
-- the two leaf tables whose CHECKs change (wall_reports, wall_actions) are rebuilt with explicit column lists.
-- 表白墙 v2：一面墙承载所有内容。帖子新增分类和小类（在共享代码中校验，因此新增分类不需要重建表）、实名或匿名、标题、结构化字段、
-- 图片，以及「最新」排序、擦亮、已出 / 已找到和过期。帖子每一个待审核的原因单独一行。上传的 JPEG 在加入帖子之前都有记录。
-- wall_posts 是六张表的父表（ON DELETE CASCADE），因此只做增量修改；CHECK 需要变化的两张叶子表（wall_reports、wall_actions）
-- 用明确的列清单重建。

-- wall_posts: additive only. Existing rows become anonymous 表白 · 表白 posts.
-- wall_posts：只做增量修改。已有的行成为匿名的「表白 · 表白」帖子。
ALTER TABLE wall_posts ADD COLUMN category TEXT NOT NULL DEFAULT 'crush';
ALTER TABLE wall_posts ADD COLUMN kind TEXT NOT NULL DEFAULT 'confess';
ALTER TABLE wall_posts ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 1 CHECK (anonymous IN (0, 1));
ALTER TABLE wall_posts ADD COLUMN title TEXT;
ALTER TABLE wall_posts ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
ALTER TABLE wall_posts ADD COLUMN media_count INTEGER NOT NULL DEFAULT 0 CHECK (media_count BETWEEN 0 AND 9);
-- feed_at orders 最新: published_at, moved forward by 擦亮.
-- feed_at 决定「最新」的顺序：即 published_at，擦亮时向前移动。
ALTER TABLE wall_posts ADD COLUMN feed_at TEXT;
ALTER TABLE wall_posts ADD COLUMN bumped_at TEXT;
ALTER TABLE wall_posts ADD COLUMN resolved_at TEXT;
ALTER TABLE wall_posts ADD COLUMN expires_at TEXT;
UPDATE wall_posts SET feed_at = published_at WHERE published_at IS NOT NULL;
DROP INDEX wall_posts_feed;
CREATE INDEX wall_posts_feed ON wall_posts (status, feed_at DESC, id DESC);
CREATE INDEX wall_posts_category_feed ON wall_posts (category, status, feed_at DESC, id DESC);

-- Every reason a pending post waits for a moderator, in place of the single hold_reason (kept for old builds).
-- 待审核帖子等待管理员的每一个原因，取代单一的 hold_reason（该列为旧版本保留）。
CREATE TABLE wall_post_holds (
  post_id TEXT NOT NULL REFERENCES wall_posts (id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('contact', 'link', 'keyword', 'image', 'category', 'review')),
  PRIMARY KEY (post_id, reason)
);
INSERT INTO wall_post_holds (post_id, reason)
  SELECT id, hold_reason FROM wall_posts WHERE status = 'pending' AND hold_reason IS NOT NULL;

-- Uploaded JPEGs before (and after) they join a post. Keys carry no member id.
-- 加入帖子之前（以及之后）的已上传 JPEG。键中不含成员 id。
CREATE TABLE wall_uploads (
  object_key TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX wall_uploads_member ON wall_uploads (member_id, created_at);
CREATE INDEX wall_uploads_created ON wall_uploads (created_at);

-- The images of a post, in order; each is the full JPEG and its preview, both from wall_uploads.
-- 帖子的图片，按顺序排列；每张都有完整的 JPEG 和预览图，两者都来自 wall_uploads。
CREATE TABLE wall_media (
  post_id TEXT NOT NULL REFERENCES wall_posts (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 8),
  object_key TEXT NOT NULL UNIQUE,
  preview_key TEXT NOT NULL UNIQUE,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  PRIMARY KEY (post_id, position)
);

-- wall_reports, rebuilt (nothing references it): the ten report reasons, and triggered_hide on the report that hid
-- its target automatically, which the per-reporter urgent cap counts. Rows, columns and the four indexes as in 0020.
-- 重建 wall_reports（没有任何表引用它）：十种投诉原因，以及在自动隐藏了目标的那条投诉上标记 triggered_hide，
-- 供按投诉人计算的紧急投诉上限统计。数据、列和四个索引与 0020 相同。
CREATE TABLE wall_reports_v2 (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('about_me', 'privacy', 'sexual', 'threat', 'harassment', 'scam', 'cheating', 'spam', 'rumour', 'other')),
  note TEXT,
  snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'dismissed')),
  resolved_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  triggered_hide INTEGER NOT NULL DEFAULT 0 CHECK (triggered_hide IN (0, 1))
);
INSERT INTO wall_reports_v2 (id, reporter_id, target_type, target_id, post_id, reason, note, snapshot, status, resolved_by, resolved_at, created_at)
  SELECT id, reporter_id, target_type, target_id, post_id, reason, note, snapshot, status, resolved_by, resolved_at, created_at FROM wall_reports;
DROP TABLE wall_reports;
ALTER TABLE wall_reports_v2 RENAME TO wall_reports;
CREATE UNIQUE INDEX wall_reports_open ON wall_reports (reporter_id, target_type, target_id) WHERE status = 'open';
CREATE INDEX wall_reports_queue ON wall_reports (status, created_at);
CREATE INDEX wall_reports_target ON wall_reports (target_type, target_id, status);
CREATE INDEX wall_reports_reporter ON wall_reports (reporter_id, created_at);

-- wall_actions, rebuilt (nothing references it): move_post joins the known actions, and meta records what a row needs
-- beyond its reason (for move_post, JSON of where the post moved from and to; NULL for every other row, old ones
-- included). Rows, the other columns and both indexes as in 0020, plus one by target for the check every report runs:
-- has a moderator cleared this item before?
-- 重建 wall_actions（没有任何表引用它）：已知操作新增 move_post，并新增 meta 记录理由之外需要保存的内容（move_post 为帖子从哪里移到哪里的
-- JSON；其他所有记录为 NULL，包括已有的记录）。数据、其余各列和两个索引与 0020 相同，另加一个按目标的索引，
-- 供每次投诉时检查：管理员此前是否处理过这条内容？
CREATE TABLE wall_actions_v2 (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES members (id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN (
    'approve_post', 'reject_post', 'hide_post', 'restore_post', 'hide_comment', 'restore_comment', 'auto_hide',
    'dismiss_reports', 'pin_post', 'unpin_post', 'mute', 'unmute', 'reveal_author', 'set_review_mode', 'move_post'
  )),
  target_type TEXT CHECK (target_type IN ('post', 'comment')),
  target_id TEXT,
  post_id TEXT,
  excerpt TEXT,
  reason TEXT,
  created_at TEXT NOT NULL,
  meta TEXT
);
INSERT INTO wall_actions_v2 (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at, meta)
  SELECT id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at, NULL FROM wall_actions;
DROP TABLE wall_actions;
ALTER TABLE wall_actions_v2 RENAME TO wall_actions;
CREATE INDEX wall_actions_log ON wall_actions (created_at DESC, id DESC);
-- The daily reveal cap counts one officer's reveal_author rows.
-- 每日查看上限统计某位管理人员的 reveal_author 记录。
CREATE INDEX wall_actions_actor ON wall_actions (actor_id, action, created_at);
-- Non-urgent reports never hide an item a moderator restored or dismissed the reports on.
-- 非紧急投诉从不隐藏管理员恢复过或驳回过投诉的内容。
CREATE INDEX wall_actions_target ON wall_actions (target_type, target_id, action);

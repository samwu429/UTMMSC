-- 表白墙, the anonymous confession wall: posts (always anonymous), comments (anonymous or signed), per-post aliases of
-- anonymous commenters, likes (a count only), reports with auto-hide, mutes placed on the author of an item, notices,
-- the moderators' action log, wall settings, and the switch for wall pushes. Nothing here is ever sent with the author
-- of anonymous content; author_id columns are read on the server only.
-- 表白墙，匿名表白墙：帖子（一律匿名）、评论（匿名或实名）、匿名评论者在每个帖子里的称呼、心动（只有数量）、
-- 带自动隐藏的投诉、施加在内容作者身上的禁言、消息、管理员操作记录、表白墙设置，以及表白墙推送开关。
-- 这里的任何数据都不会连同匿名内容的作者一起发出；author_id 列只在服务端读取。

-- One confession. status: published on the wall, pending for a moderator (hold_reason contact or review), hidden by a
-- moderator or by reports (auto_hidden 1, with no moderation_reason), rejected while pending. published_at is set when
-- it reaches the wall; deleted_at is the author's own delete, after which nobody sees it. client_id makes a retried
-- publish return the first. There is no stored comment count: it is counted live with the rule the detail page shows
-- comments by, so it cannot drift when a signer's account is disabled or restored.
-- 一条表白。status：published 已上墙；pending 等待管理员审核（hold_reason 为 contact 或 review）；hidden 被管理员或投诉
-- 隐藏（auto_hidden 为 1 时是投诉自动隐藏，此时没有 moderation_reason）；rejected 审核未通过。上墙时填写 published_at；
-- deleted_at 是作者自己删除，之后谁也看不到。client_id 让重试的发布返回第一次的帖子。不保存评论数：评论数按详情页显示评论的同一规则实时统计，
-- 因此署名者的账号被停用或恢复时也不会出现偏差。
CREATE TABLE wall_posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  body TEXT NOT NULL,
  to_line TEXT,
  theme TEXT NOT NULL CHECK (theme IN ('plum', 'sage', 'sand', 'mist', 'clay', 'ink')),
  status TEXT NOT NULL CHECK (status IN ('published', 'pending', 'hidden', 'rejected')),
  hold_reason TEXT CHECK (hold_reason IN ('contact', 'review')),
  auto_hidden INTEGER NOT NULL DEFAULT 0 CHECK (auto_hidden IN (0, 1)),
  moderated_at TEXT,
  moderated_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  moderation_reason TEXT,
  pinned_at TEXT,
  pinned_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  like_count INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  created_at TEXT NOT NULL,
  published_at TEXT,
  deleted_at TEXT,
  UNIQUE (author_id, client_id)
);

-- 最新 walks (status, published_at, id) newest first; the moderation queue walks pending posts oldest first.
-- 「最新」按 (status, published_at, id) 从新到旧遍历；审核队列按从旧到新遍历待审核帖子。
CREATE INDEX wall_posts_feed ON wall_posts (status, published_at DESC, id DESC);
CREATE INDEX wall_posts_queue ON wall_posts (status, created_at, id);
-- 我的表白 and the daily cap, which counts deleted posts too.
-- 「我的表白」和每日上限；每日上限也计入已删除的帖子。
CREATE INDEX wall_posts_author ON wall_posts (author_id, created_at);
CREATE INDEX wall_posts_pinned ON wall_posts (pinned_at) WHERE pinned_at IS NOT NULL;

-- A comment. anonymous 1 shows alias (from wall_aliases) instead of the member; the post's author always comments as
-- alias 0 (楼主). A moderator's hide sets hidden_at (auto_hidden 1, with no hidden_reason, when reports did it); a
-- delete by the comment's author or the post's author sets deleted_at, after which nobody sees it.
-- 一条评论。anonymous 为 1 时显示称呼 alias（来自 wall_aliases）而不是成员本人；帖子作者在自己帖子下始终以称呼 0（楼主）评论。
-- 管理员隐藏时填写 hidden_at（投诉自动隐藏时 auto_hidden 为 1，且没有 hidden_reason）；评论作者或帖子作者删除时填写 deleted_at，
-- 之后谁也看不到。
CREATE TABLE wall_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES wall_posts (id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  anonymous INTEGER NOT NULL CHECK (anonymous IN (0, 1)),
  alias INTEGER CHECK (alias >= 0),
  reply_to_comment_id TEXT REFERENCES wall_comments (id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  hidden_at TEXT,
  hidden_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  hidden_reason TEXT,
  auto_hidden INTEGER NOT NULL DEFAULT 0 CHECK (auto_hidden IN (0, 1)),
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE (author_id, client_id),
  -- An anonymous comment always has its alias, and a signed one never has one.
  -- 匿名评论一定有称呼，实名评论一定没有。
  CHECK ((anonymous = 1 AND alias IS NOT NULL) OR (anonymous = 0 AND alias IS NULL))
);

CREATE INDEX wall_comments_post ON wall_comments (post_id, created_at, id);
CREATE INDEX wall_comments_author ON wall_comments (author_id, created_at);
-- Child key of reply_to_comment_id, so deleting a comment finds the replies to it without a scan.
-- reply_to_comment_id 的子键：删除评论时无需扫描即可找到对它的回复。
CREATE INDEX wall_comments_reply ON wall_comments (reply_to_comment_id);
CREATE INDEX wall_comments_hidden ON wall_comments (hidden_at) WHERE hidden_at IS NOT NULL;

-- The name each member uses on one post: 0 is the post's author (楼主), written with the post; each new anonymous
-- commenter gets the next number, in the same batch as their first anonymous comment. The same member keeps it.
-- 每位成员在某个帖子里使用的称呼：0 是帖子作者（楼主），与帖子一起写入；每位新的匿名评论者在第一条匿名评论的同一批次中得到下一个编号，
-- 之后保持不变。
CREATE TABLE wall_aliases (
  post_id TEXT NOT NULL REFERENCES wall_posts (id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  alias INTEGER NOT NULL CHECK (alias >= 0),
  PRIMARY KEY (post_id, member_id),
  UNIQUE (post_id, alias)
);

CREATE INDEX wall_aliases_member ON wall_aliases (member_id);

-- 心动. Nobody is ever told who liked; wall_posts.like_count is recounted in the same batch as every change.
-- 心动。从不告诉任何人是谁心动；每次变化都在同一批次中重新统计 wall_posts.like_count。
CREATE TABLE wall_likes (
  post_id TEXT NOT NULL REFERENCES wall_posts (id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (post_id, member_id)
);

CREATE INDEX wall_likes_member ON wall_likes (member_id, created_at);

-- Reports outlive the content on purpose (no foreign key to it) and keep the body as it was when reported, without
-- the author. The reporter is never shown to anyone. One open report per member and item, so open reports on an item
-- come from distinct members.
-- 投诉有意比内容存在得更久（不引用内容的外键），并保留被投诉时的正文，不含作者。投诉人从不显示给任何人。
-- 每位成员对同一内容只有一条未处理的投诉，因此一条内容的未处理投诉来自不同的成员。
CREATE TABLE wall_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('harassment', 'privacy', 'sexual', 'spam', 'other')),
  note TEXT,
  snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'dismissed')),
  resolved_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX wall_reports_open ON wall_reports (reporter_id, target_type, target_id) WHERE status = 'open';
CREATE INDEX wall_reports_queue ON wall_reports (status, created_at);
CREATE INDEX wall_reports_target ON wall_reports (target_type, target_id, status);
CREATE INDEX wall_reports_reporter ON wall_reports (reporter_id, created_at);

-- A mute placed on the author of one item. Moderators see the item, never the member. A new mute is always a new row,
-- so placing one never fails or says the author was muted already; the member's effective mute is the active row that
-- ends last. until NULL lasts until a moderator lifts it.
-- 施加在某条内容作者身上的禁言。管理员看到的是内容，从不是成员。每次禁言都是新的一行，因此施加禁言从不会失败，
-- 也不会透露作者已被禁言；成员实际的禁言是结束得最晚的那一条有效记录。until 为 NULL 表示直到管理员解除。
CREATE TABLE wall_mutes (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  until TEXT,
  reason TEXT NOT NULL,
  created_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  lifted_at TEXT,
  lifted_by TEXT REFERENCES members (id) ON DELETE SET NULL
);

CREATE INDEX wall_mutes_member ON wall_mutes (member_id, lifted_at);
CREATE INDEX wall_mutes_target ON wall_mutes (target_type, target_id);
CREATE INDEX wall_mutes_active ON wall_mutes (created_at) WHERE lifted_at IS NULL;

-- 表白墙消息. actor_id is the liker of a like notice, kept on the server only so one member's likes notify once; it is
-- never sent. comment and reply notices name their comment, whose voice (alias or signed member) is what the recipient
-- sees. text holds the moderator's or the mute's reason; until the end of a mute ('forever' until lifted). auto_hidden
-- 1 marks a hidden notice written because reports hid the item, not a person; such a notice has no text.
-- 表白墙消息。actor_id 是心动消息的心动者，只在服务端保存，使同一成员的心动只通知一次；从不发出。
-- comment 和 reply 消息指向其评论，收件人看到的是该评论的称呼（匿名称呼或实名成员）。text 保存管理员或禁言的理由；
-- until 是禁言的结束时间（'forever' 表示直到解除）。auto_hidden 为 1 表示这条 hidden 消息是因投诉自动隐藏而写入的，
-- 并非某个人的操作；这样的消息没有 text。
CREATE TABLE wall_notices (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('like', 'comment', 'reply', 'approved', 'rejected', 'hidden', 'restored', 'muted')),
  post_id TEXT REFERENCES wall_posts (id) ON DELETE CASCADE,
  comment_id TEXT REFERENCES wall_comments (id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES members (id) ON DELETE CASCADE,
  text TEXT,
  until TEXT,
  auto_hidden INTEGER NOT NULL DEFAULT 0 CHECK (auto_hidden IN (0, 1)),
  created_at TEXT NOT NULL,
  read_at TEXT,
  CHECK (auto_hidden = 0 OR (kind = 'hidden' AND text IS NULL))
);

CREATE INDEX wall_notices_inbox ON wall_notices (recipient_id, created_at DESC, id DESC);
CREATE INDEX wall_notices_unread ON wall_notices (recipient_id) WHERE read_at IS NULL;
CREATE UNIQUE INDEX wall_notices_like ON wall_notices (recipient_id, post_id, actor_id) WHERE kind = 'like';
-- Child keys of the post and comment foreign keys.
-- 帖子和评论外键的子键。
CREATE INDEX wall_notices_post ON wall_notices (post_id);
CREATE INDEX wall_notices_comment ON wall_notices (comment_id);

-- 操作记录: every moderator decision, auto-hide (actor and reason NULL), reveal and settings change. Append-only, kept
-- after the content is gone, read by every wall officer. It names the target and an excerpt, never the author, and a
-- reveal never stores the member it showed.
-- 操作记录：每一次管理员决定、自动隐藏（actor 和 reason 为 NULL）、查看作者和设置修改。只追加，内容删除后仍保留，所有表白墙管理人员都能查看。
-- 它记录目标和摘要，从不记录作者；查看作者也从不保存所看到的成员。
CREATE TABLE wall_actions (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES members (id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN (
    'approve_post', 'reject_post', 'hide_post', 'restore_post', 'hide_comment', 'restore_comment', 'auto_hide',
    'dismiss_reports', 'pin_post', 'unpin_post', 'mute', 'unmute', 'reveal_author', 'set_review_mode'
  )),
  target_type TEXT CHECK (target_type IN ('post', 'comment')),
  target_id TEXT,
  post_id TEXT,
  excerpt TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX wall_actions_log ON wall_actions (created_at DESC, id DESC);
-- The daily reveal cap counts one officer's reveal_author rows.
-- 每日查看上限统计某位管理人员的 reveal_author 记录。
CREATE INDEX wall_actions_actor ON wall_actions (actor_id, action, created_at);

-- Wall settings by key. review_mode (发布前审核) is off while absent.
-- 按键保存的表白墙设置。没有记录时 review_mode（发布前审核）为 off。
CREATE TABLE wall_settings (
  key TEXT PRIMARY KEY CHECK (key IN ('review_mode')),
  value TEXT NOT NULL,
  updated_by TEXT REFERENCES members (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  CHECK (key <> 'review_mode' OR value IN ('off', 'all'))
);

-- Pushes for comments, replies and decisions on a pending confession. A missing row still means on.
-- 评论、回复和待审核表白结果的推送开关。没有记录仍表示开启。
ALTER TABLE notification_prefs ADD COLUMN wall INTEGER NOT NULL DEFAULT 1;

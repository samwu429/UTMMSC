-- 表白墙 v2, second step: apply AFTER the v2 Worker is deployed (see the deploy order in apps/api/README.md). Between
-- `migrate:remote` (0021) and `deploy`, the v1 Worker keeps running on the new schema and writes rows that 0021's
-- one-time backfill never saw: a post it publishes or approves gets no feed_at, so it drops out of 最新 and search,
-- and a post it holds gets no wall_post_holds row, so the queue and 我的帖子 show it without a reason. This repeats
-- both backfills for those rows only. Everything else 0021 did is schema or a rebuild that keeps every row, and the
-- v1 Worker's other writes (likes, comments, reports, actions, notices, mutes) already fit it. Safe to run again.
-- 表白墙 v2 第二步：在 v2 Worker 部署之后执行（部署顺序见 apps/api/README.md）。在 `migrate:remote`（0021）与 `deploy` 之间，
-- v1 Worker 仍在新结构上运行，写入的行是 0021 的一次性回填没有见过的：它发布或通过的帖子没有 feed_at，因此不会出现在「最新」和搜索中；
-- 它留待审核的帖子没有 wall_post_holds 记录，因此审核队列和「我的帖子」显示它时没有原因。这里只对这些行重复这两项回填。0021 做的其他事
-- 都是结构变化，或保留每一行的重建；v1 Worker 的其他写入（心动、评论、投诉、操作记录、消息、禁言）本来就符合新结构。可以重复执行。

-- A post that was published (or approved) without a feed time gets its publish time, as 0021 gave every post then.
-- 发布（或通过审核）时没有排序时间的帖子，像 0021 当时对所有帖子那样，以发布时间作为排序时间。
UPDATE wall_posts SET feed_at = published_at WHERE feed_at IS NULL AND published_at IS NOT NULL;

-- A pending post with a legacy reason and no hold row gets that reason as its hold, as in 0021.
-- 有旧版原因却没有审核原因记录的待审核帖子，像 0021 那样把该原因记为一行审核原因。
INSERT OR IGNORE INTO wall_post_holds (post_id, reason)
  SELECT p.id, p.hold_reason FROM wall_posts p
  WHERE p.status = 'pending' AND p.hold_reason IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM wall_post_holds h WHERE h.post_id = p.id);

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WALL_REPORT_REASONS, type WallReportReason } from '@utmmsc/shared';
import { shouldAutoHide, WALL_REPORT_CLEARING_ACTIONS, type WallAutoHideFacts } from '../../domain/wall/moderation';
import { insertWallReport, type WallReportTarget } from './wall-interactions';
import { createSqliteD1, sqlite, type SqliteD1 } from './testing/sqlite-d1';

const NOW = '2026-10-24T12:00:00.000Z';
const DAY_AGO = '2026-10-23T12:00:00.000Z';
const HOUR_AGO = '2026-10-24T11:00:00.000Z';
const TWO_DAYS_AGO = '2026-10-22T12:00:00.000Z';
/** Joined long ago: counts as a reporter. */
/** 很早以前加入：作为投诉人计入。 */
const OLD = '2026-01-01T00:00:00.000Z';
/** Joined three days ago: files reports, but they never hide anything. */
/** 三天前加入：可以投诉，但其投诉从不隐藏任何内容。 */
const NEW = '2026-10-21T12:00:00.000Z';
/** Joined exactly WALL_REPORTER_MIN_DAYS ago: counts. */
/** 恰好在 WALL_REPORTER_MIN_DAYS 天前加入：计入。 */
const EDGE = '2026-10-10T12:00:00.000Z';

const POST: WallReportTarget = { targetType: 'post', targetId: 'wps_1', postId: 'wps_1', body: '一条帖子' };
const COMMENT: WallReportTarget = { targetType: 'comment', targetId: 'wcm_1', postId: 'wps_1', body: '一条评论' };

/** A small seeded generator, so a failing scenario can be replayed. */
/** 一个带种子的小型随机数生成器，以便重现失败的场景。 */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.skipIf(!sqlite)('insertWallReport and shouldAutoHide', () => {
  let d1: SqliteD1;
  let reports = 0;

  const member = (id: string, createdAt: string) =>
    d1.rows(
      "INSERT INTO members (id, email, display_name, password_hash, status, role, enrollment_status, graduation_year, created_at, updated_at) VALUES (?, ?, ?, 'x', 'active', 'student', 'student', 2026, ?, ?)",
      id,
      `${id}@mail.utoronto.ca`,
      id,
      createdAt,
      createdAt,
    );
  const report = (reporterId: string, target: WallReportTarget, fields: { status?: string; reason?: WallReportReason; at?: string; triggered?: number } = {}) => {
    reports += 1;
    d1.rows(
      'INSERT INTO wall_reports (id, reporter_id, target_type, target_id, post_id, reason, snapshot, status, created_at, triggered_hide) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      `wrp_seed_${reports}`,
      reporterId,
      target.targetType,
      target.targetId,
      target.postId,
      fields.reason ?? 'spam',
      target.body,
      fields.status ?? 'open',
      fields.at ?? HOUR_AGO,
      fields.triggered ?? 0,
    );
  };
  const logAction = (action: string, target: WallReportTarget) =>
    d1.rows(
      "INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, created_at) VALUES (?, 'mod', ?, ?, ?, ?, '', ?)",
      `wac_seed_${action}_${target.targetId}`,
      action,
      target.targetType,
      target.targetId,
      target.postId,
      HOUR_AGO,
    );
  const hidden = (target: WallReportTarget) =>
    target.targetType === 'post'
      ? d1.rows<{ n: number }>("SELECT COUNT(*) AS n FROM wall_posts WHERE id = ? AND status = 'hidden' AND auto_hidden = 1", target.targetId)[0]?.n
      : d1.rows<{ n: number }>('SELECT COUNT(*) AS n FROM wall_comments WHERE id = ? AND hidden_at IS NOT NULL AND auto_hidden = 1', target.targetId)[0]?.n;

  const post = (id: string) =>
    d1.rows(
      `INSERT INTO wall_posts (id, author_id, client_id, category, kind, anonymous, body, theme, status, created_at, published_at, feed_at)
       VALUES (?, 'author', ?, 'crush', 'confess', 1, '一条帖子', 'plum', 'published', ?, ?, ?)`,
      id,
      `cid_${id}`,
      TWO_DAYS_AGO,
      TWO_DAYS_AGO,
      TWO_DAYS_AGO,
    );
  /** A fresh database with the author, a moderator, an anonymous published post wps_1 and an anonymous comment on it. */
  /** 一个全新的数据库：作者、一位管理员、一条已上墙的匿名帖 wps_1 以及其下的一条匿名评论。 */
  const seed = () => {
    d1 = createSqliteD1();
    reports = 0;
    member('author', OLD);
    member('mod', OLD);
    post('wps_1');
    d1.rows(
      "INSERT INTO wall_comments (id, post_id, author_id, client_id, anonymous, alias, body, created_at) VALUES ('wcm_1', 'wps_1', 'author', 'cid_c1', 1, 0, '一条评论', ?)",
      TWO_DAYS_AGO,
    );
  };

  beforeEach(seed);

  afterEach(() => d1.close());

  it('hides exactly when shouldAutoHide says so, over random scenarios of both targets', async () => {
    const random = generator(20261024);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    const outcomes = new Set<string>();
    for (let round = 0; round < 60; round += 1) {
      d1.close();
      seed();
      const target = pick([POST, COMMENT]);
      const other: WallReportTarget = { targetType: 'post', targetId: 'wps_other', postId: 'wps_other', body: '别的帖子' };
      const joined = pick([OLD, NEW, EDGE]);
      member('reporter', joined);
      const reason = pick(WALL_REPORT_REASONS);
      // The reporter's earlier hides: some in the last day, one older that must not count.
      // 投诉人此前触发的隐藏：一些在最近一天内，另有一条更早的不应计入。
      const urgentHidesLastDay = Math.floor(random() * 5);
      for (let i = 0; i < urgentHidesLastDay; i += 1) report('reporter', { ...other, targetId: `wps_u${i}` }, { status: pick(['open', 'upheld', 'dismissed']), reason: 'about_me', triggered: 1 });
      if (random() < 0.5) report('reporter', { ...other, targetId: 'wps_old' }, { reason: 'threat', at: TWO_DAYS_AGO, triggered: 1 });
      const dismissedBefore = random() < 0.3;
      if (dismissedBefore) report('reporter', target, { status: 'dismissed', reason: pick(WALL_REPORT_REASONS), at: TWO_DAYS_AGO });
      if (random() < 0.3) report('reporter', other, { status: 'dismissed' });
      if (random() < 0.3) report('reporter', target, { status: 'upheld', at: TWO_DAYS_AGO });
      // Other members' reports on the item: open ones by members who count and by new ones, and closed ones.
      // 其他成员对该内容的投诉：计入成员和新成员的未处理投诉，以及已处理的投诉。
      const othersOld = Math.floor(random() * 4);
      const othersNew = Math.floor(random() * 3);
      for (let i = 0; i < othersOld; i += 1) {
        member(`old${i}`, pick([OLD, EDGE]));
        report(`old${i}`, target);
      }
      for (let i = 0; i < othersNew; i += 1) {
        member(`new${i}`, NEW);
        report(`new${i}`, target, { reason: pick(WALL_REPORT_REASONS) });
      }
      if (random() < 0.4) {
        member('closed', OLD);
        report('closed', target, { status: pick(['upheld', 'dismissed']) });
      }
      const cleared = random() < 0.35;
      if (cleared) logAction(pick(WALL_REPORT_CLEARING_ACTIONS), target);
      // An approval before the item was published clears nothing, like any other action.
      // 发布前的审核通过与其他操作一样，不算处理过投诉。
      if (random() < 0.4) logAction(pick(['approve_post', 'pin_post', 'reveal_author', 'mute', 'hide_post', 'move_post']), target);
      if (random() < 0.3) logAction(pick(WALL_REPORT_CLEARING_ACTIONS), other);

      const reporterEligible = joined !== NEW;
      const facts: WallAutoHideFacts = {
        reason,
        reporterEligible,
        urgentHidesLastDay,
        dismissedBefore,
        eligibleOpenReports: othersOld + (reporterEligible ? 1 : 0),
        cleared,
      };
      const expected = shouldAutoHide(facts);
      outcomes.add(String(expected));
      const label = `round ${round}: ${target.targetType} ${JSON.stringify(facts)}`;
      const result = await insertWallReport(d1.db, 'reporter', target, { reason, note: null }, NOW, DAY_AGO);
      expect(result, label).toEqual({ status: 'filed', autoHidden: expected !== null });
      expect(hidden(target), label).toBe(expected === null ? 0 : 1);
      const filed = d1.rows<{ triggered_hide: number }>("SELECT triggered_hide FROM wall_reports WHERE reporter_id = 'reporter' AND target_id = ? AND status = 'open'", target.targetId);
      expect(filed, label).toEqual([{ triggered_hide: expected === 'urgent' ? 1 : 0 }]);
      const logged = d1.rows<{ actor_id: string | null; reason: string | null }>("SELECT actor_id, reason FROM wall_actions WHERE action = 'auto_hide'");
      expect(logged, label).toEqual(expected === null ? [] : [{ actor_id: null, reason: null }]);
      const notices = d1.rows<{ recipient_id: string; auto_hidden: number }>("SELECT recipient_id, auto_hidden FROM wall_notices WHERE kind = 'hidden'");
      expect(notices, label).toEqual(expected === null ? [] : [{ recipient_id: 'author', auto_hidden: 1 }]);
    }
    // The scenarios reach all three answers.
    // 这些场景覆盖了全部三种结果。
    expect([...outcomes].sort()).toEqual(['null', 'reports', 'urgent']);
  });

  it('hides an approved post at the threshold, but never one restored or whose reports were dismissed', async () => {
    // A 租房 post is always approved before it shows; enough 诈骗 reports must still take it down.
    // 租房帖总是先审核通过才会显示；足够多的「诈骗」投诉仍然必须能把它撤下。
    const target = (id: string): WallReportTarget => ({ targetType: 'post', targetId: id, postId: id, body: '一条帖子' });
    const fileThree = async (id: string) => {
      for (let i = 0; i < 3; i += 1) {
        member(`${id}_r${i}`, OLD);
        await insertWallReport(d1.db, `${id}_r${i}`, target(id), { reason: 'scam', note: null }, NOW, DAY_AGO);
      }
    };
    for (const id of ['wps_approved', 'wps_restored', 'wps_dismissed']) post(id);
    logAction('approve_post', target('wps_approved'));
    logAction('restore_post', target('wps_restored'));
    logAction('dismiss_reports', target('wps_dismissed'));
    for (const id of ['wps_approved', 'wps_restored', 'wps_dismissed']) await fileThree(id);
    expect(hidden(target('wps_approved'))).toBe(1);
    expect(hidden(target('wps_restored'))).toBe(0);
    expect(hidden(target('wps_dismissed'))).toBe(0);
  });

  it('caps urgent hides at three a day per reporter, counted by triggered_hide', async () => {
    member('reporter', OLD);
    const target = (id: string): WallReportTarget => ({ targetType: 'post', targetId: id, postId: id, body: '一条帖子' });
    for (let i = 2; i <= 5; i += 1) post(`wps_${i}`);
    const answers: boolean[] = [];
    for (let i = 2; i <= 5; i += 1) {
      const result = await insertWallReport(d1.db, 'reporter', target(`wps_${i}`), { reason: 'about_me', note: null }, NOW, DAY_AGO);
      answers.push(result.status === 'filed' && result.autoHidden);
    }
    expect(answers).toEqual([true, true, true, false]);
    expect(d1.rows("SELECT target_id, triggered_hide FROM wall_reports WHERE reporter_id = 'reporter' ORDER BY target_id")).toEqual([
      { target_id: 'wps_2', triggered_hide: 1 },
      { target_id: 'wps_3', triggered_hide: 1 },
      { target_id: 'wps_4', triggered_hide: 1 },
      { target_id: 'wps_5', triggered_hide: 0 },
    ]);
    // A day later the cap has room again.
    // 一天之后上限又有了余量。
    d1.rows("UPDATE wall_reports SET created_at = ? WHERE reporter_id = 'reporter'", TWO_DAYS_AGO);
    d1.rows("DELETE FROM wall_reports WHERE target_id = 'wps_5'");
    const again = await insertWallReport(d1.db, 'reporter', target('wps_5'), { reason: 'sexual', note: null }, NOW, DAY_AGO);
    expect(again).toEqual({ status: 'filed', autoHidden: true });
  });

  it('refuses a report on a hidden post or on a comment of one, writing nothing', async () => {
    member('reporter', OLD);
    d1.rows("UPDATE wall_posts SET status = 'hidden' WHERE id = 'wps_1'");
    expect(await insertWallReport(d1.db, 'reporter', POST, { reason: 'threat', note: null }, NOW, DAY_AGO)).toEqual({ status: 'refused' });
    expect(await insertWallReport(d1.db, 'reporter', COMMENT, { reason: 'threat', note: null }, NOW, DAY_AGO)).toEqual({ status: 'refused' });
    expect(d1.rows('SELECT id FROM wall_reports')).toEqual([]);
    expect(d1.rows('SELECT id FROM wall_actions')).toEqual([]);
  });

  it('refuses a report on a signed post whose author left, like any post nobody can see', async () => {
    member('reporter', OLD);
    d1.rows("UPDATE wall_posts SET anonymous = 0, category = 'market', kind = 'sell' WHERE id = 'wps_1'");
    d1.rows("UPDATE members SET status = 'disabled' WHERE id = 'author'");
    expect(await insertWallReport(d1.db, 'reporter', POST, { reason: 'scam', note: null }, NOW, DAY_AGO)).toEqual({ status: 'refused' });
    expect(await insertWallReport(d1.db, 'reporter', COMMENT, { reason: 'scam', note: null }, NOW, DAY_AGO)).toEqual({ status: 'refused' });
    d1.rows("UPDATE members SET status = 'active' WHERE id = 'author'");
    expect(await insertWallReport(d1.db, 'reporter', POST, { reason: 'scam', note: null }, NOW, DAY_AGO)).toEqual({ status: 'filed', autoHidden: false });
  });

  it('keeps every statement of the batch on indexes, the clearing check included', async () => {
    member('reporter', OLD);
    d1.statements.length = 0;
    for (const target of [POST, COMMENT] as const) {
      await insertWallReport(d1.db, 'reporter', target, { reason: 'privacy', note: null }, NOW, DAY_AGO);
    }
    const plans = d1.statements.map((statement) => d1.explain(statement).join('\n'));
    const all = plans.join('\n');
    expect(all).toMatch(/wall_actions_target/);
    expect(all).toMatch(/wall_reports_reporter/);
    expect(all).toMatch(/wall_reports_target/);
    for (const plan of plans) expect(plan).not.toMatch(/SCAN wall_(reports|actions|posts|comments)\b(?! USING)/);
  });
});

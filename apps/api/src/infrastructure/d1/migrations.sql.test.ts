import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSqliteD1, migrationFiles, sqlite, type SqliteD1 } from './testing/sqlite-d1';
import { listWallLatest } from './wall-posts';

/**
 * Migrations 0017 (timetable), 0018 (channel icons), 0019 (stickers), 0020 (wall), 0021 (wall v2) and 0022 (wall v2
 * backfill) on real SQLite: they apply on top of a database that already has rows, keep those rows, and enforce what
 * their tables promise. Store and route tests cover the queries.
 * 迁移 0017（课表）、0018（频道图标）、0019（表情）、0020（表白墙）、0021（表白墙 v2）和 0022（表白墙 v2 回填）在真实 SQLite 上的检查：
 * 它们能在已有数据的数据库上执行、保留已有的行，并保证表所承诺的约束。查询本身由各存储和接口的测试覆盖。
 */

const NOW = '2026-10-24T16:00:00.000Z';

function member(d1: SqliteD1, id: string): void {
  d1.rows(
    "INSERT INTO members (id, email, display_name, password_hash, status, role, enrollment_status, graduation_year, created_at, updated_at) VALUES (?, ?, 'A', 'h', 'active', 'student', 'student', 2026, ?, ?)",
    id,
    `${id}@mail.utoronto.ca`,
    NOW,
    NOW,
  );
}

function count(d1: SqliteD1, sql: string, ...params: unknown[]): number {
  return Number(d1.rows<{ n: number }>(sql, ...params)[0]?.n ?? 0);
}

describe.skipIf(!sqlite)('migrations 0017 to 0019', () => {
  it('follow 0016 in order, with no number used twice', () => {
    const files = migrationFiles();
    const names = files.map((migration) => migration.name);
    expect(names.indexOf('0017_timetable.sql')).toBe(names.indexOf('0016_moments.sql') + 1);
    expect(names.indexOf('0018_channel_icons.sql')).toBe(names.indexOf('0017_timetable.sql') + 1);
    expect(names.indexOf('0019_stickers.sql')).toBe(names.indexOf('0018_channel_icons.sql') + 1);
    expect(files.map((migration) => migration.number)).toEqual(files.map((_, index) => index + 1));
  });

  it('apply on top of 0016 and keep the rows already there', () => {
    const d1 = createSqliteD1({ migrate: false });
    try {
      d1.migrate({ to: 16 });
      member(d1, 'm1');
      d1.rows("INSERT INTO notification_prefs (member_id, messages, events, preview, moments, updated_at) VALUES ('m1', 0, 1, 1, 0, ?)", NOW);
      d1.rows("INSERT INTO channels (id, slug, name, audience, post_policy, created_at) VALUES ('ch_1', 'general', 'General', 'all', 'members', ?)", NOW);
      d1.migrate({ from: 17 });
      expect(d1.rows('SELECT messages, moments, timetable FROM notification_prefs')).toEqual([{ messages: 0, moments: 0, timetable: 1 }]);
      expect(d1.rows("SELECT name, icon_key, icon_updated_at FROM channels WHERE id = 'ch_1'")).toEqual([{ name: 'General', icon_key: null, icon_updated_at: null }]);
      expect(count(d1, 'SELECT count(*) AS n FROM channels WHERE icon_key IS NOT NULL OR icon_updated_at IS NOT NULL')).toBe(0);
      const tables = d1.rows<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'timetable_%' ORDER BY name").map((row) => row.name);
      expect(tables).toEqual(['timetable_assignments', 'timetable_courses', 'timetable_meetings', 'timetable_reminders', 'timetable_settings', 'timetable_skips', 'timetable_terms']);
    } finally {
      d1.close();
    }
  });

  describe('constraints', () => {
    let d1: SqliteD1;

    beforeEach(() => {
      d1 = createSqliteD1();
      member(d1, 'm1');
      member(d1, 'm2');
      d1.rows("INSERT INTO timetable_terms (id, member_id, name, starts_on, ends_on, created_at, updated_at) VALUES ('tt_1', 'm1', 'Fall', '2026-09-03', '2026-12-02', ?, ?)", NOW, NOW);
      d1.rows("INSERT INTO timetable_courses (id, member_id, term_id, code, color, created_at, updated_at) VALUES ('tc_1', 'm1', 'tt_1', 'MAT102H5F', 'purple', ?, ?)", NOW, NOW);
    });

    afterEach(() => {
      d1.close();
    });

    const meeting = (id: string, weekday: number, start: number, end: number, rule = 'all', list: string | null = null) =>
      d1.rows(
        'INSERT INTO timetable_meetings (id, course_id, member_id, weekday, start_min, end_min, week_rule, week_list, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        'tc_1',
        'm1',
        weekday,
        start,
        end,
        rule,
        list,
        NOW,
        NOW,
      );

    it('gives a settings row the documented defaults and refuses other values', () => {
      d1.rows("INSERT INTO timetable_settings (member_id, updated_at) VALUES ('m1', ?)", NOW);
      expect(d1.rows('SELECT rev, class_reminders, class_lead_min, assignment_offsets, show_weekend, locale FROM timetable_settings')).toEqual([
        { rev: 0, class_reminders: 0, class_lead_min: 10, assignment_offsets: '["1d","1h"]', show_weekend: 'always', locale: 'zh' },
      ]);
      expect(() => d1.rows("UPDATE timetable_settings SET class_lead_min = 25 WHERE member_id = 'm1'")).toThrow(/CHECK constraint/);
      expect(() => d1.rows("UPDATE timetable_settings SET assignment_offsets = '{}' WHERE member_id = 'm1'")).toThrow(/CHECK constraint/);
      expect(() => d1.rows("UPDATE timetable_settings SET locale = 'fr' WHERE member_id = 'm1'")).toThrow(/CHECK constraint/);
    });

    it('keeps meetings on 5-minute steps inside the day, ending after they start, with a list only for list weeks', () => {
      expect(() => meeting('tm_a', 1, 542, 600)).toThrow(/CHECK constraint/);
      expect(() => meeting('tm_a', 8, 540, 600)).toThrow(/CHECK constraint/);
      expect(() => meeting('tm_a', 1, 600, 600)).toThrow(/CHECK constraint/);
      expect(() => meeting('tm_a', 1, 600, 1445)).toThrow(/CHECK constraint/);
      expect(() => meeting('tm_a', 1, 600, 660, 'list', null)).toThrow(/CHECK constraint/);
      expect(() => meeting('tm_a', 1, 600, 660, 'all', '[1]')).toThrow(/CHECK constraint/);
      expect(() => meeting('tm_a', 1, 600, 660, 'list', '{"a":1}')).toThrow(/CHECK constraint/);
      meeting('tm_a', 1, 600, 660);
      meeting('tm_b', 3, 540, 590, 'list', '[1,3]');
      expect(count(d1, 'SELECT count(*) AS n FROM timetable_meetings')).toBe(2);
    });

    it('keeps one holiday and one single skip per date, so a repeat is ignored', () => {
      meeting('tm_a', 1, 600, 660);
      const skip = 'INSERT INTO timetable_skips (member_id, on_date, meeting_id, label, created_at) VALUES (?, ?, ?, NULL, ?) ON CONFLICT DO NOTHING';
      d1.rows(skip, 'm1', '2026-10-12', null, NOW);
      d1.rows(skip, 'm1', '2026-10-12', null, NOW);
      d1.rows(skip, 'm1', '2026-10-12', 'tm_a', NOW);
      d1.rows(skip, 'm1', '2026-10-12', 'tm_a', NOW);
      d1.rows(skip, 'm2', '2026-10-12', null, NOW);
      expect(count(d1, "SELECT count(*) AS n FROM timetable_skips WHERE member_id = 'm1'")).toBe(2);
      expect(count(d1, 'SELECT count(*) AS n FROM timetable_skips')).toBe(3);
    });

    it('claims a class occurrence once, and ties each reminder row to exactly one source', () => {
      meeting('tm_a', 1, 600, 660);
      const claim =
        "INSERT INTO timetable_reminders (member_id, kind, meeting_id, occurs_at, offset_key, send_at, expires_at, status, attempts, claimed_at, created_at) VALUES ('m1', 'class', 'tm_a', ?, '10m', ?, ?, 'sending', 1, ?, ?) ON CONFLICT DO NOTHING RETURNING id";
      expect(d1.rows(claim, '2026-10-26T14:00:00.000Z', '2026-10-26T13:50:00.000Z', '2026-10-26T14:00:00.000Z', NOW, NOW)).toHaveLength(1);
      expect(d1.rows(claim, '2026-10-26T14:00:00.000Z', '2026-10-26T13:40:00.000Z', '2026-10-26T14:00:00.000Z', NOW, NOW)).toHaveLength(0);
      expect(d1.rows(claim, '2026-10-26T14:30:00.000Z', '2026-10-26T14:20:00.000Z', '2026-10-26T14:30:00.000Z', NOW, NOW)).toHaveLength(1);
      expect(() =>
        d1.rows(
          "INSERT INTO timetable_reminders (member_id, kind, assignment_id, occurs_at, offset_key, send_at, expires_at, created_at) VALUES ('m1', 'class', NULL, 'x', 'x', 'x', 'x', ?) ON CONFLICT DO NOTHING",
          NOW,
        ),
      ).toThrow(/CHECK constraint/);
      expect(() => d1.rows("UPDATE timetable_reminders SET status = 'lost'")).toThrow(/CHECK constraint/);
    });

    it('cascades a course delete to meetings, single skips and class reminders, and keeps its assignments', () => {
      meeting('tm_a', 1, 600, 660);
      d1.rows("INSERT INTO timetable_skips (member_id, on_date, meeting_id, created_at) VALUES ('m1', '2026-10-12', NULL, ?), ('m1', '2026-10-19', 'tm_a', ?)", NOW, NOW);
      d1.rows(
        "INSERT INTO timetable_reminders (member_id, kind, meeting_id, occurs_at, offset_key, send_at, expires_at, created_at) VALUES ('m1', 'class', 'tm_a', '2026-10-26T14:00:00.000Z', '10m', '2026-10-26T13:50:00.000Z', '2026-10-26T14:00:00.000Z', ?)",
        NOW,
      );
      d1.rows("INSERT INTO timetable_assignments (id, member_id, course_id, title, due_at, remind_offsets, created_at, updated_at) VALUES ('ta_1', 'm1', 'tc_1', 'PS3', '2026-10-31T03:59:00.000Z', '[\"1d\"]', ?, ?)", NOW, NOW);
      d1.rows(
        "INSERT INTO timetable_reminders (member_id, kind, assignment_id, occurs_at, offset_key, send_at, expires_at, created_at) VALUES ('m1', 'assignment', 'ta_1', '2026-10-31T03:59:00.000Z', '1d', '2026-10-30T03:59:00.000Z', '2026-10-31T03:59:00.000Z', ?)",
        NOW,
      );
      d1.rows("DELETE FROM timetable_courses WHERE id = 'tc_1'");
      expect(count(d1, 'SELECT count(*) AS n FROM timetable_meetings')).toBe(0);
      expect(d1.rows('SELECT on_date, meeting_id FROM timetable_skips')).toEqual([{ on_date: '2026-10-12', meeting_id: null }]);
      expect(d1.rows('SELECT kind FROM timetable_reminders')).toEqual([{ kind: 'assignment' }]);
      expect(d1.rows('SELECT course_id FROM timetable_assignments')).toEqual([{ course_id: null }]);
    });

    it('cascades a term delete to its courses and a member delete to everything', () => {
      meeting('tm_a', 1, 600, 660);
      d1.rows("DELETE FROM timetable_terms WHERE id = 'tt_1'");
      expect(count(d1, 'SELECT count(*) AS n FROM timetable_courses')).toBe(0);
      d1.rows("INSERT INTO timetable_settings (member_id, updated_at) VALUES ('m1', ?)", NOW);
      d1.rows("INSERT INTO timetable_assignments (id, member_id, title, due_at, created_at, updated_at) VALUES ('ta_1', 'm1', 'PS3', '2026-10-31T03:59:00.000Z', ?, ?)", NOW, NOW);
      d1.rows("DELETE FROM members WHERE id = 'm1'");
      for (const table of ['timetable_settings', 'timetable_terms', 'timetable_courses', 'timetable_meetings', 'timetable_skips', 'timetable_assignments', 'timetable_reminders']) {
        expect(count(d1, `SELECT count(*) AS n FROM ${table}`)).toBe(0);
      }
    });

    it('stores a channel icon only as an upload key or a preset', () => {
      d1.rows("INSERT INTO channels (id, slug, name, audience, post_policy, created_at) VALUES ('ch_1', 'general', 'General', 'all', 'members', ?)", NOW);
      d1.rows("UPDATE channels SET icon_key = 'channel-icon/ch_1/cic_0123456789abcdEF.webp', icon_updated_at = ? WHERE id = 'ch_1'", NOW);
      d1.rows("UPDATE channels SET icon_key = 'preset:announce' WHERE id = 'ch_1'");
      d1.rows("UPDATE channels SET icon_key = NULL WHERE id = 'ch_1'");
      expect(() => d1.rows("UPDATE channels SET icon_key = 'avatar/m1/ava_x.jpg' WHERE id = 'ch_1'")).toThrow(/CHECK constraint/);
      expect(() => d1.rows("UPDATE channels SET icon_key = 'https://example.com/x.png' WHERE id = 'ch_1'")).toThrow(/CHECK constraint/);
    });
  });
});

describe.skipIf(!sqlite)('migration 0019 (stickers)', () => {
  const STICKER = 'stk_0123456789abcdefghijkl';
  const OTHER = 'stk_lkjihgfedcba9876543210';

  const object = (d1: SqliteD1, id: string, createdBy: string | null, fields: Record<string, unknown> = {}) => {
    const row = { type: 'gif', width: 240, height: 240, bytes: 1000, animated: 1, state: 'ready', ...fields };
    d1.rows(
      'INSERT INTO sticker_objects (id, type, width, height, bytes, animated, state, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      row.type,
      row.width,
      row.height,
      row.bytes,
      row.animated,
      row.state,
      createdBy,
      NOW,
    );
  };
  const collect = (d1: SqliteD1, memberId: string, stickerId: string, position: number) =>
    d1.rows("INSERT INTO member_stickers (member_id, sticker_id, thumb, position, added_at) VALUES (?, ?, 'AbCdEfGhIjKlMnOpQrStUv', ?, ?)", memberId, stickerId, position, NOW);

  it('applies on top of 0018, keeps the rows already there and starts empty', () => {
    const d1 = createSqliteD1({ migrate: false });
    try {
      d1.migrate({ to: 18 });
      member(d1, 'm1');
      d1.rows("INSERT INTO channels (id, slug, name, audience, post_policy, created_at, icon_key) VALUES ('ch_1', 'general', 'General', 'all', 'members', ?, 'preset:chat')", NOW);
      d1.migrate({ from: 19 });
      expect(d1.rows('SELECT id, display_name FROM members')).toEqual([{ id: 'm1', display_name: 'A' }]);
      expect(d1.rows("SELECT icon_key FROM channels WHERE id = 'ch_1'")).toEqual([{ icon_key: 'preset:chat' }]);
      for (const table of ['sticker_objects', 'sticker_thumbs', 'member_stickers', 'sticker_counts', 'sticker_daily']) {
        expect(count(d1, `SELECT count(*) AS n FROM ${table}`)).toBe(0);
      }
    } finally {
      d1.close();
    }
  });

  describe('constraints', () => {
    let d1: SqliteD1;

    beforeEach(() => {
      d1 = createSqliteD1();
      member(d1, 'm1');
      member(d1, 'm2');
    });

    afterEach(() => {
      d1.close();
    });

    it('gives a file row the documented defaults and refuses values outside its CHECKs', () => {
      d1.rows("INSERT INTO sticker_objects (id, type, width, height, bytes, created_by, created_at) VALUES (?, 'png', 10, 20, 30, 'm1', ?)", STICKER, NOW);
      expect(d1.rows('SELECT animated, state, sent_at, sweep_at, blocked_at, reserves FROM sticker_objects')).toEqual([
        { animated: 0, state: 'pending', sent_at: null, sweep_at: null, blocked_at: null, reserves: 1 },
      ]);
      // reserves starts at 1 for the reserve that wrote the row and can never be unset or fall to 0.
      // reserves 从写入这条记录的那次预留的 1 开始，永远不能为空，也不能降到 0。
      expect(() => d1.rows('UPDATE sticker_objects SET reserves = 0')).toThrow(/CHECK constraint/);
      expect(() => d1.rows('UPDATE sticker_objects SET reserves = NULL')).toThrow(/NOT NULL constraint/);
      expect(() => object(d1, OTHER, 'm1', { type: 'jpg' })).toThrow(/CHECK constraint/);
      expect(() => object(d1, OTHER, 'm1', { type: 'svg' })).toThrow(/CHECK constraint/);
      expect(() => object(d1, OTHER, 'm1', { width: 0 })).toThrow(/CHECK constraint/);
      expect(() => object(d1, OTHER, 'm1', { height: -1 })).toThrow(/CHECK constraint/);
      expect(() => object(d1, OTHER, 'm1', { bytes: 0 })).toThrow(/CHECK constraint/);
      expect(() => object(d1, OTHER, 'm1', { animated: 2 })).toThrow(/CHECK constraint/);
      expect(() => object(d1, OTHER, 'm1', { state: 'gone' })).toThrow(/CHECK constraint/);
      expect(() => object(d1, OTHER, 'nobody')).toThrow(/FOREIGN KEY constraint/);
      for (const state of ['pending', 'ready', 'deleting']) d1.rows('UPDATE sticker_objects SET state = ? WHERE id = ?', state, STICKER);
      expect(() => d1.rows("UPDATE sticker_objects SET type = 'bmp'")).toThrow(/CHECK constraint/);
    });

    it('keeps one collection row per member and file, and gives counters their defaults', () => {
      object(d1, STICKER, 'm1');
      collect(d1, 'm1', STICKER, 1);
      expect(() => collect(d1, 'm1', STICKER, 2)).toThrow(/UNIQUE constraint/);
      expect(() => collect(d1, 'm1', OTHER, 2)).toThrow(/FOREIGN KEY constraint/);
      collect(d1, 'm2', STICKER, 1);
      d1.rows("INSERT INTO sticker_counts (scope) VALUES ('m1'), ('*')");
      expect(d1.rows("SELECT items, live_bytes, version, token FROM sticker_counts WHERE scope = '*'")).toEqual([{ items: 0, live_bytes: 0, version: 0, token: null }]);
      d1.rows("INSERT INTO sticker_daily (day, scope) VALUES ('2026-10-26', 'm1')");
      expect(d1.rows('SELECT uploads, upload_bytes, edits, lists, token FROM sticker_daily')).toEqual([{ uploads: 0, upload_bytes: 0, edits: 0, lists: 0, token: null }]);
      expect(() => d1.rows("INSERT INTO sticker_daily (day, scope) VALUES ('2026-10-26', 'm1')")).toThrow(/UNIQUE constraint/);
      d1.rows("INSERT INTO sticker_daily (day, scope) VALUES ('2026-10-26', '*'), ('2026-10-27', 'm1')");
      expect(count(d1, 'SELECT count(*) AS n FROM sticker_daily')).toBe(3);
    });

    it('cascades a member delete to their collection and keeps the files they created, without a creator', () => {
      object(d1, STICKER, 'm1');
      object(d1, OTHER, 'm2');
      collect(d1, 'm1', STICKER, 1);
      collect(d1, 'm1', OTHER, 2);
      collect(d1, 'm2', STICKER, 1);
      d1.rows("DELETE FROM members WHERE id = 'm1'");
      expect(d1.rows('SELECT member_id, sticker_id FROM member_stickers')).toEqual([{ member_id: 'm2', sticker_id: STICKER }]);
      expect(d1.rows('SELECT id, created_by FROM sticker_objects ORDER BY id')).toEqual([
        { id: STICKER, created_by: null },
        { id: OTHER, created_by: 'm2' },
      ]);
    });

    it('cascades a file delete to its stills, and refuses it while a collection uses the file', () => {
      object(d1, STICKER, 'm1');
      object(d1, OTHER, 'm1');
      d1.rows("INSERT INTO sticker_thumbs (sticker_id, thumb, created_at) VALUES (?, 'AAAAAAAAAAAAAAAAAAAAAA', ?), (?, 'BBBBBBBBBBBBBBBBBBBBBB', ?), (?, 'CCCCCCCCCCCCCCCCCCCCCC', ?)", STICKER, NOW, STICKER, NOW, OTHER, NOW);
      expect(() => d1.rows("INSERT INTO sticker_thumbs (sticker_id, thumb, created_at) VALUES (?, 'AAAAAAAAAAAAAAAAAAAAAA', ?)", STICKER, NOW)).toThrow(/UNIQUE constraint/);
      collect(d1, 'm2', OTHER, 1);
      d1.rows('DELETE FROM sticker_objects WHERE id = ?', STICKER);
      expect(d1.rows('SELECT sticker_id, thumb FROM sticker_thumbs')).toEqual([{ sticker_id: OTHER, thumb: 'CCCCCCCCCCCCCCCCCCCCCC' }]);
      expect(() => d1.rows('DELETE FROM sticker_objects WHERE id = ?', OTHER)).toThrow(/FOREIGN KEY constraint/);
      expect(count(d1, 'SELECT count(*) AS n FROM sticker_objects')).toBe(1);
    });

    it('creates the indexes the sweep, the list and the foreign keys rely on', () => {
      const indexes = d1.rows<{ name: string; tbl_name: string; sql: string }>(
        "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND (tbl_name LIKE 'sticker_%' OR tbl_name = 'member_stickers') ORDER BY name",
      );
      expect(indexes.map((index) => `${index.tbl_name}.${index.name}`)).toEqual([
        'member_stickers.member_stickers_order',
        'member_stickers.member_stickers_sticker',
        'sticker_objects.sticker_objects_creator',
        'sticker_objects.sticker_objects_sweep',
      ]);
      expect(indexes.find((index) => index.name === 'sticker_objects_sweep')?.sql).toMatch(/WHERE sent_at IS NULL AND blocked_at IS NULL/);
      const sweep = d1.explain({ sql: 'SELECT id FROM sticker_objects WHERE sent_at IS NULL AND blocked_at IS NULL AND sweep_at <= ? ORDER BY sweep_at LIMIT 50', params: [NOW] }).join('\n');
      expect(sweep).toMatch(/USING INDEX sticker_objects_sweep/);
      const list = d1.explain({ sql: 'SELECT sticker_id FROM member_stickers WHERE member_id = ? ORDER BY position DESC', params: ['m1'] }).join('\n');
      expect(list).toMatch(/USING (COVERING )?INDEX member_stickers_order/);
      expect(list).not.toMatch(/TEMP B-TREE/);
    });
  });
});

describe.skipIf(!sqlite)('migration 0020 (wall)', () => {
  const post = (d1: SqliteD1, id: string, authorId: string, fields: Record<string, unknown> = {}) => {
    const row = { status: 'published', hold_reason: null, theme: 'plum', client_id: `cid_${id}`, ...fields };
    d1.rows(
      'INSERT INTO wall_posts (id, author_id, client_id, body, theme, status, hold_reason, created_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      authorId,
      row.client_id,
      '表白',
      row.theme,
      row.status,
      row.hold_reason,
      NOW,
      row.status === 'published' ? NOW : null,
    );
  };
  const comment = (d1: SqliteD1, id: string, postId: string, authorId: string, anonymous: number, alias: number | null, clientId = `cid_${id}`) =>
    d1.rows(
      'INSERT INTO wall_comments (id, post_id, author_id, client_id, anonymous, alias, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      postId,
      authorId,
      clientId,
      anonymous,
      alias,
      '评论',
      NOW,
    );

  it('follows 0019 in order', () => {
    const names = migrationFiles().map((migration) => migration.name);
    expect(names.indexOf('0020_wall.sql')).toBe(names.indexOf('0019_stickers.sql') + 1);
  });

  it('applies on top of 0019, keeps the rows already there and turns wall pushes on', () => {
    const d1 = createSqliteD1({ migrate: false });
    try {
      d1.migrate({ to: 19 });
      member(d1, 'm1');
      d1.rows("INSERT INTO notification_prefs (member_id, messages, events, preview, moments, timetable, updated_at) VALUES ('m1', 0, 1, 1, 0, 1, ?)", NOW);
      d1.migrate({ from: 20, to: 20 });
      expect(d1.rows('SELECT messages, moments, timetable, wall FROM notification_prefs')).toEqual([{ messages: 0, moments: 0, timetable: 1, wall: 1 }]);
      const tables = d1.rows<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'wall_%' ORDER BY name").map((row) => row.name);
      expect(tables).toEqual(['wall_actions', 'wall_aliases', 'wall_comments', 'wall_likes', 'wall_mutes', 'wall_notices', 'wall_posts', 'wall_reports', 'wall_settings']);
      for (const table of tables) expect(count(d1, `SELECT count(*) AS n FROM ${table}`)).toBe(0);
    } finally {
      d1.close();
    }
  });

  describe('constraints', () => {
    let d1: SqliteD1;

    beforeEach(() => {
      d1 = createSqliteD1();
      member(d1, 'm1');
      member(d1, 'm2');
    });

    afterEach(() => {
      d1.close();
    });

    it('keeps posts to their themes and states, with one clientId per author', () => {
      post(d1, 'wps_1', 'm1');
      expect(d1.rows('SELECT auto_hidden, like_count, pinned_at, deleted_at FROM wall_posts')).toEqual([{ auto_hidden: 0, like_count: 0, pinned_at: null, deleted_at: null }]);
      // The comment count is counted live, never stored, so it cannot drift from the comments shown.
      // 评论数实时统计，从不保存，因此不会与显示的评论不一致。
      expect(d1.rows("SELECT name FROM pragma_table_info('wall_posts') WHERE name = 'comment_count'")).toEqual([]);
      expect(() => post(d1, 'wps_2', 'm1', { client_id: 'cid_wps_1' })).toThrow(/UNIQUE constraint/);
      post(d1, 'wps_3', 'm2', { client_id: 'cid_wps_1' });
      expect(() => post(d1, 'wps_4', 'm1', { theme: 'gold' })).toThrow(/CHECK constraint/);
      expect(() => post(d1, 'wps_5', 'm1', { status: 'deleted' })).toThrow(/CHECK constraint/);
      expect(() => post(d1, 'wps_6', 'm1', { status: 'pending', hold_reason: 'spam' })).toThrow(/CHECK constraint/);
      expect(() => post(d1, 'wps_7', 'nobody')).toThrow(/FOREIGN KEY constraint/);
      expect(() => d1.rows("UPDATE wall_posts SET like_count = -1 WHERE id = 'wps_1'")).toThrow(/CHECK constraint/);
    });

    it('gives an anonymous comment an alias and a signed one none, with one alias number per post', () => {
      post(d1, 'wps_1', 'm1');
      comment(d1, 'wcm_1', 'wps_1', 'm2', 1, 1);
      comment(d1, 'wcm_2', 'wps_1', 'm2', 0, null);
      expect(() => comment(d1, 'wcm_3', 'wps_1', 'm2', 1, null)).toThrow(/CHECK constraint/);
      expect(() => comment(d1, 'wcm_4', 'wps_1', 'm2', 0, 2)).toThrow(/CHECK constraint/);
      expect(() => comment(d1, 'wcm_5', 'wps_1', 'm2', 1, 1, 'cid_wcm_1')).toThrow(/UNIQUE constraint/);
      d1.rows("INSERT INTO wall_aliases (post_id, member_id, alias) VALUES ('wps_1', 'm1', 0), ('wps_1', 'm2', 1)");
      expect(() => d1.rows("INSERT INTO wall_aliases (post_id, member_id, alias) VALUES ('wps_1', 'm2', 2)")).toThrow(/UNIQUE constraint/);
      member(d1, 'm3');
      expect(() => d1.rows("INSERT INTO wall_aliases (post_id, member_id, alias) VALUES ('wps_1', 'm3', 1)")).toThrow(/UNIQUE constraint/);
    });

    it('keeps one open report per member and item, and one like notice per liker and post', () => {
      post(d1, 'wps_1', 'm1');
      const report = (id: string, status = 'open') =>
        d1.rows(
          "INSERT INTO wall_reports (id, reporter_id, target_type, target_id, post_id, reason, snapshot, status, created_at) VALUES (?, 'm2', 'post', 'wps_1', 'wps_1', 'spam', '表白', ?, ?)",
          id,
          status,
          NOW,
        );
      report('wrp_1');
      expect(() => report('wrp_2')).toThrow(/UNIQUE constraint/);
      report('wrp_3', 'dismissed');
      d1.rows("UPDATE wall_reports SET status = 'upheld' WHERE id = 'wrp_1'");
      report('wrp_4');
      expect(() => report('wrp_5', 'closed')).toThrow(/CHECK constraint/);
      const like = (id: string) =>
        d1.rows("INSERT INTO wall_notices (id, recipient_id, kind, post_id, actor_id, created_at) VALUES (?, 'm1', 'like', 'wps_1', 'm2', ?)", id, NOW);
      like('wnt_1');
      expect(() => like('wnt_2')).toThrow(/UNIQUE constraint/);
      expect(() => d1.rows("INSERT INTO wall_notices (id, recipient_id, kind, created_at) VALUES ('wnt_3', 'm1', 'poke', ?)", NOW)).toThrow(/CHECK constraint/);
      // Only a hidden notice may be marked automatic, and then it carries no reason.
      // 只有 hidden 消息可以标为自动隐藏，此时不带理由。
      const hidden = (id: string, kind: string, text: string | null) =>
        d1.rows("INSERT INTO wall_notices (id, recipient_id, kind, post_id, text, auto_hidden, created_at) VALUES (?, 'm1', ?, 'wps_1', ?, 1, ?)", id, kind, text, NOW);
      hidden('wnt_4', 'hidden', null);
      expect(d1.rows("SELECT auto_hidden FROM wall_notices WHERE id = 'wnt_1'")).toEqual([{ auto_hidden: 0 }]);
      expect(() => hidden('wnt_5', 'hidden', '多人投诉')).toThrow(/CHECK constraint/);
      expect(() => hidden('wnt_6', 'restored', null)).toThrow(/CHECK constraint/);
    });

    it('logs only the known actions and keeps the review switch to off or all', () => {
      expect(() => d1.rows("INSERT INTO wall_actions (id, actor_id, action, created_at) VALUES ('wac_1', 'm1', 'delete_post', ?)", NOW)).toThrow(/CHECK constraint/);
      d1.rows("INSERT INTO wall_actions (id, actor_id, action, created_at) VALUES ('wac_2', NULL, 'auto_hide', ?)", NOW);
      d1.rows("INSERT INTO wall_settings (key, value, updated_by, updated_at) VALUES ('review_mode', 'all', 'm1', ?)", NOW);
      expect(() => d1.rows("UPDATE wall_settings SET value = 'some'")).toThrow(/CHECK constraint/);
      expect(() => d1.rows("INSERT INTO wall_settings (key, value, updated_at) VALUES ('other', 'x', ?)", NOW)).toThrow(/CHECK constraint/);
    });

    it('cascades a member delete to their wall content and keeps the log without the officer', () => {
      post(d1, 'wps_1', 'm1');
      post(d1, 'wps_2', 'm2');
      comment(d1, 'wcm_1', 'wps_2', 'm1', 1, 1);
      d1.rows("INSERT INTO wall_likes (post_id, member_id, created_at) VALUES ('wps_2', 'm1', ?)", NOW);
      d1.rows("INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, created_at) VALUES ('wac_1', 'm1', 'hide_post', 'post', 'wps_2', 'wps_2', '表白', ?)", NOW);
      d1.rows("DELETE FROM members WHERE id = 'm1'");
      expect(d1.rows('SELECT id FROM wall_posts')).toEqual([{ id: 'wps_2' }]);
      expect(count(d1, 'SELECT count(*) AS n FROM wall_comments')).toBe(0);
      expect(count(d1, 'SELECT count(*) AS n FROM wall_likes')).toBe(0);
      expect(d1.rows('SELECT id, actor_id FROM wall_actions')).toEqual([{ id: 'wac_1', actor_id: null }]);
    });

    it('walks the feed, the inbox and the log by their indexes', () => {
      // Since 0021 the feed is ordered by feed_at, which a 擦亮 moves forward.
      // 自 0021 起，信息流按 feed_at 排序，擦亮会让它向前移动。
      const feed = d1
        .explain({
          sql: "SELECT id FROM wall_posts WHERE status = 'published' AND deleted_at IS NULL AND pinned_at IS NULL ORDER BY feed_at DESC, id DESC LIMIT 21",
          params: [],
        })
        .join('\n');
      expect(feed).toMatch(/USING INDEX wall_posts_feed/);
      expect(feed).not.toMatch(/TEMP B-TREE/);
      const inbox = d1.explain({ sql: 'SELECT id FROM wall_notices WHERE recipient_id = ? ORDER BY created_at DESC, id DESC LIMIT 31', params: ['m1'] }).join('\n');
      expect(inbox).toMatch(/USING (COVERING )?INDEX wall_notices_inbox/);
      expect(inbox).not.toMatch(/TEMP B-TREE/);
      const log = d1.explain({ sql: 'SELECT id FROM wall_actions ORDER BY created_at DESC, id DESC LIMIT 31', params: [] }).join('\n');
      expect(log).toMatch(/wall_actions_log/);
      expect(log).not.toMatch(/TEMP B-TREE/);
    });
  });
});

describe.skipIf(!sqlite)('migration 0021 (wall v2)', () => {
  const OLD_POST = 'INSERT INTO wall_posts (id, author_id, client_id, body, to_line, theme, status, hold_reason, created_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
  const v2Post = (d1: SqliteD1, id: string, authorId: string, fields: Record<string, unknown> = {}) => {
    const row = { category: 'market', kind: 'sell', anonymous: 0, media_count: 0, status: 'published', ...fields };
    d1.rows(
      `INSERT INTO wall_posts (id, author_id, client_id, category, kind, anonymous, title, body, theme, status, media_count, created_at, published_at, feed_at)
       VALUES (?, ?, ?, ?, ?, ?, '台灯', '', 'sand', ?, ?, ?, ?, ?)`,
      id,
      authorId,
      `cid_${id}`,
      row.category,
      row.kind,
      row.anonymous,
      row.status,
      row.media_count,
      NOW,
      NOW,
      NOW,
    );
  };
  const key = (n: number) => `wall/${n.toString(16).padStart(32, '0')}.jpg`;
  const upload = (d1: SqliteD1, n: number, memberId: string) =>
    d1.rows('INSERT INTO wall_uploads (object_key, member_id, width, height, bytes, created_at) VALUES (?, ?, 800, 600, 1000, ?)', key(n), memberId, NOW);
  const media = (d1: SqliteD1, postId: string, position: number, objectKey: string, previewKey: string) =>
    d1.rows('INSERT INTO wall_media (post_id, position, object_key, preview_key, width, height) VALUES (?, ?, ?, ?, 800, 600)', postId, position, objectKey, previewKey);

  it('follows 0020 in order', () => {
    const names = migrationFiles().map((migration) => migration.name);
    expect(names.indexOf('0021_wall_v2.sql')).toBe(names.indexOf('0020_wall.sql') + 1);
  });

  it('applies on top of 0020, turning every post into an anonymous 表白 and keeping every row of every wall table', () => {
    const d1 = createSqliteD1({ migrate: false });
    try {
      d1.migrate({ to: 20 });
      member(d1, 'm1');
      member(d1, 'm2');
      const later = '2026-10-25T09:00:00.000Z';
      d1.rows(OLD_POST, 'wps_pub', 'm1', 'cid_1', '喜欢你', '三楼', 'sage', 'published', null, NOW, later);
      d1.rows(OLD_POST, 'wps_contact', 'm1', 'cid_2', '加我', null, 'plum', 'pending', 'contact', NOW, null);
      d1.rows(OLD_POST, 'wps_review', 'm2', 'cid_3', '你好', null, 'plum', 'pending', 'review', NOW, null);
      d1.rows(OLD_POST, 'wps_hidden', 'm2', 'cid_4', '隐藏', null, 'plum', 'hidden', null, NOW, NOW);
      d1.rows("INSERT INTO wall_aliases (post_id, member_id, alias) VALUES ('wps_pub', 'm1', 0), ('wps_pub', 'm2', 1)");
      d1.rows("INSERT INTO wall_comments (id, post_id, author_id, client_id, anonymous, alias, body, created_at) VALUES ('wcm_1', 'wps_pub', 'm2', 'cid_c1', 1, 1, '加油', ?)", NOW);
      d1.rows("INSERT INTO wall_likes (post_id, member_id, created_at) VALUES ('wps_pub', 'm2', ?)", NOW);
      d1.rows(
        `INSERT INTO wall_reports (id, reporter_id, target_type, target_id, post_id, reason, note, snapshot, status, resolved_by, resolved_at, created_at)
         VALUES ('wrp_1', 'm2', 'post', 'wps_pub', 'wps_pub', 'privacy', '是我', '喜欢你', 'open', NULL, NULL, ?),
                ('wrp_2', 'm1', 'comment', 'wcm_1', 'wps_pub', 'spam', NULL, '加油', 'dismissed', 'm2', ?, ?)`,
        NOW,
        later,
        NOW,
      );
      d1.rows(
        `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
         VALUES ('wac_1', 'm2', 'reveal_author', 'comment', 'wcm_1', 'wps_pub', '加油', '骚扰', ?), ('wac_2', NULL, 'auto_hide', 'post', 'wps_hidden', 'wps_hidden', '隐藏', NULL, ?)`,
        NOW,
        later,
      );
      // A like notice, an automatic hidden notice and a mute, which reference posts and members but no rebuilt table.
      // 一条心动消息、一条自动隐藏消息和一条禁言，它们引用帖子和成员，但不引用任何重建的表。
      d1.rows(
        `INSERT INTO wall_notices (id, recipient_id, kind, post_id, actor_id, text, auto_hidden, created_at, read_at)
         VALUES ('wnt_like', 'm1', 'like', 'wps_pub', 'm2', NULL, 0, ?, NULL), ('wnt_hidden', 'm2', 'hidden', 'wps_hidden', NULL, NULL, 1, ?, ?)`,
        NOW,
        later,
        later,
      );
      d1.rows(
        `INSERT INTO wall_mutes (id, member_id, target_type, target_id, post_id, excerpt, until, reason, created_by, created_at, lifted_at, lifted_by)
         VALUES ('wmu_1', 'm2', 'comment', 'wcm_1', 'wps_pub', '加油', ?, '骚扰', 'm1', ?, NULL, NULL)`,
        later,
        NOW,
      );
      const before = {
        reports: d1.rows('SELECT * FROM wall_reports ORDER BY id'),
        actions: d1.rows('SELECT * FROM wall_actions ORDER BY id'),
        notices: d1.rows('SELECT * FROM wall_notices ORDER BY id'),
        mutes: d1.rows('SELECT * FROM wall_mutes ORDER BY id'),
      };
      expect(before.notices).toHaveLength(2);
      expect(before.mutes).toHaveLength(1);
      d1.migrate({ from: 21, to: 21 });

      expect(
        d1.rows(
          'SELECT id, category, kind, anonymous, title, to_line, details, media_count, published_at, feed_at, bumped_at, resolved_at, expires_at, theme, hold_reason FROM wall_posts ORDER BY id',
        ),
      ).toEqual([
        { id: 'wps_contact', category: 'crush', kind: 'confess', anonymous: 1, title: null, to_line: null, details: '{}', media_count: 0, published_at: null, feed_at: null, bumped_at: null, resolved_at: null, expires_at: null, theme: 'plum', hold_reason: 'contact' },
        { id: 'wps_hidden', category: 'crush', kind: 'confess', anonymous: 1, title: null, to_line: null, details: '{}', media_count: 0, published_at: NOW, feed_at: NOW, bumped_at: null, resolved_at: null, expires_at: null, theme: 'plum', hold_reason: null },
        { id: 'wps_pub', category: 'crush', kind: 'confess', anonymous: 1, title: null, to_line: '三楼', details: '{}', media_count: 0, published_at: later, feed_at: later, bumped_at: null, resolved_at: null, expires_at: null, theme: 'sage', hold_reason: null },
        { id: 'wps_review', category: 'crush', kind: 'confess', anonymous: 1, title: null, to_line: null, details: '{}', media_count: 0, published_at: null, feed_at: null, bumped_at: null, resolved_at: null, expires_at: null, theme: 'plum', hold_reason: 'review' },
      ]);
      // Every pending post keeps its reason as a hold row.
      // 每条待审核帖子的原因都保留为一行审核原因。
      expect(d1.rows('SELECT post_id, reason FROM wall_post_holds ORDER BY post_id')).toEqual([
        { post_id: 'wps_contact', reason: 'contact' },
        { post_id: 'wps_review', reason: 'review' },
      ]);
      // The rebuilt leaf tables keep every row and column, reports start without a triggered hide, and old log rows
      // without meta.
      // 重建的叶子表保留每一行和每一列，投诉一开始都没有触发隐藏，旧的操作记录没有 meta。
      expect(d1.rows('SELECT * FROM wall_reports ORDER BY id')).toEqual(before.reports.map((row) => ({ ...row, triggered_hide: 0 })));
      expect(d1.rows('SELECT * FROM wall_actions ORDER BY id')).toEqual(before.actions.map((row) => ({ ...row, meta: null })));
      // The children of wall_posts are untouched, notices and mutes included, row for row.
      // wall_posts 的子表没有被改动，消息和禁言也逐行保持原样。
      expect(d1.rows('SELECT * FROM wall_notices ORDER BY id')).toEqual(before.notices);
      expect(d1.rows('SELECT * FROM wall_mutes ORDER BY id')).toEqual(before.mutes);
      expect(count(d1, 'SELECT count(*) AS n FROM wall_comments')).toBe(1);
      expect(count(d1, 'SELECT count(*) AS n FROM wall_likes')).toBe(1);
      expect(count(d1, 'SELECT count(*) AS n FROM wall_aliases')).toBe(2);
      expect(d1.rows('PRAGMA foreign_key_check')).toEqual([]);
      const tables = d1.rows<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'wall_%' ORDER BY name").map((row) => row.name);
      expect(tables).toEqual([
        'wall_actions',
        'wall_aliases',
        'wall_comments',
        'wall_likes',
        'wall_media',
        'wall_mutes',
        'wall_notices',
        'wall_post_holds',
        'wall_posts',
        'wall_reports',
        'wall_settings',
        'wall_uploads',
      ]);
      const indexes = d1
        .rows<{ name: string; sql: string }>(
          "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('wall_reports', 'wall_actions', 'wall_posts', 'wall_uploads') AND sql IS NOT NULL ORDER BY name",
        )
        .map((row) => `${row.name}: ${row.sql.replace(/\s+/g, ' ')}`);
      expect(indexes).toEqual([
        'wall_actions_actor: CREATE INDEX wall_actions_actor ON wall_actions (actor_id, action, created_at)',
        'wall_actions_log: CREATE INDEX wall_actions_log ON wall_actions (created_at DESC, id DESC)',
        'wall_actions_target: CREATE INDEX wall_actions_target ON wall_actions (target_type, target_id, action)',
        'wall_posts_author: CREATE INDEX wall_posts_author ON wall_posts (author_id, created_at)',
        'wall_posts_category_feed: CREATE INDEX wall_posts_category_feed ON wall_posts (category, status, feed_at DESC, id DESC)',
        'wall_posts_feed: CREATE INDEX wall_posts_feed ON wall_posts (status, feed_at DESC, id DESC)',
        'wall_posts_pinned: CREATE INDEX wall_posts_pinned ON wall_posts (pinned_at) WHERE pinned_at IS NOT NULL',
        'wall_posts_queue: CREATE INDEX wall_posts_queue ON wall_posts (status, created_at, id)',
        "wall_reports_open: CREATE UNIQUE INDEX wall_reports_open ON wall_reports (reporter_id, target_type, target_id) WHERE status = 'open'",
        'wall_reports_queue: CREATE INDEX wall_reports_queue ON wall_reports (status, created_at)',
        'wall_reports_reporter: CREATE INDEX wall_reports_reporter ON wall_reports (reporter_id, created_at)',
        'wall_reports_target: CREATE INDEX wall_reports_target ON wall_reports (target_type, target_id, status)',
        'wall_uploads_created: CREATE INDEX wall_uploads_created ON wall_uploads (created_at)',
        'wall_uploads_member: CREATE INDEX wall_uploads_member ON wall_uploads (member_id, created_at)',
      ]);
      // A member delete still cascades through the rebuilt tables.
      // 删除成员仍会级联到重建的表。
      d1.rows("DELETE FROM members WHERE id = 'm2'");
      expect(d1.rows('SELECT id, resolved_by FROM wall_reports')).toEqual([{ id: 'wrp_2', resolved_by: null }]);
      expect(d1.rows('SELECT id, actor_id FROM wall_actions ORDER BY id')).toEqual([
        { id: 'wac_1', actor_id: null },
        { id: 'wac_2', actor_id: null },
      ]);
    } finally {
      d1.close();
    }
  });

  describe('constraints', () => {
    let d1: SqliteD1;

    beforeEach(() => {
      d1 = createSqliteD1();
      member(d1, 'm1');
      member(d1, 'm2');
    });

    afterEach(() => {
      d1.close();
    });

    it('keeps identity a flag, the image count within 0..9 and holds to the known reasons', () => {
      v2Post(d1, 'wps_1', 'm1');
      expect(() => v2Post(d1, 'wps_2', 'm1', { anonymous: 2 })).toThrow(/CHECK constraint/);
      expect(() => v2Post(d1, 'wps_3', 'm1', { media_count: 10 })).toThrow(/CHECK constraint/);
      expect(() => v2Post(d1, 'wps_4', 'm1', { media_count: -1 })).toThrow(/CHECK constraint/);
      v2Post(d1, 'wps_5', 'm1', { media_count: 9 });
      for (const reason of ['contact', 'link', 'keyword', 'image', 'category', 'review']) d1.rows('INSERT INTO wall_post_holds (post_id, reason) VALUES (?, ?)', 'wps_1', reason);
      expect(() => d1.rows("INSERT INTO wall_post_holds (post_id, reason) VALUES ('wps_1', 'spam')")).toThrow(/CHECK constraint/);
      expect(() => d1.rows("INSERT INTO wall_post_holds (post_id, reason) VALUES ('wps_1', 'link')")).toThrow(/UNIQUE constraint/);
      expect(() => d1.rows("INSERT INTO wall_post_holds (post_id, reason) VALUES ('nope', 'link')")).toThrow(/FOREIGN KEY constraint/);
    });

    it('gives each image one position of 0..8 and each key one post', () => {
      v2Post(d1, 'wps_1', 'm1');
      v2Post(d1, 'wps_2', 'm1');
      media(d1, 'wps_1', 0, key(1), key(2));
      media(d1, 'wps_1', 8, key(3), key(4));
      expect(() => media(d1, 'wps_1', 9, key(5), key(6))).toThrow(/CHECK constraint/);
      expect(() => media(d1, 'wps_1', 0, key(5), key(6))).toThrow(/UNIQUE constraint/);
      expect(() => media(d1, 'wps_2', 0, key(1), key(6))).toThrow(/UNIQUE constraint/);
      expect(() => media(d1, 'wps_2', 0, key(5), key(2))).toThrow(/UNIQUE constraint/);
      expect(() => media(d1, 'nope', 0, key(5), key(6))).toThrow(/FOREIGN KEY constraint/);
    });

    it('drops holds and images with their post, and uploads with their member', () => {
      v2Post(d1, 'wps_1', 'm1');
      d1.rows("INSERT INTO wall_post_holds (post_id, reason) VALUES ('wps_1', 'image')");
      media(d1, 'wps_1', 0, key(1), key(2));
      upload(d1, 1, 'm1');
      upload(d1, 2, 'm1');
      upload(d1, 3, 'm2');
      expect(() => upload(d1, 1, 'm2')).toThrow(/UNIQUE constraint/);
      expect(() => upload(d1, 4, 'nobody')).toThrow(/FOREIGN KEY constraint/);
      d1.rows("DELETE FROM wall_posts WHERE id = 'wps_1'");
      expect(count(d1, 'SELECT count(*) AS n FROM wall_post_holds')).toBe(0);
      expect(count(d1, 'SELECT count(*) AS n FROM wall_media')).toBe(0);
      d1.rows("DELETE FROM members WHERE id = 'm1'");
      expect(d1.rows('SELECT object_key FROM wall_uploads')).toEqual([{ object_key: key(3) }]);
    });

    it('accepts the ten report reasons with triggered_hide, and move_post in the log', () => {
      v2Post(d1, 'wps_1', 'm1');
      const report = (id: string, reason: string, triggered = 0) =>
        d1.rows(
          "INSERT INTO wall_reports (id, reporter_id, target_type, target_id, post_id, reason, snapshot, created_at, triggered_hide) VALUES (?, 'm2', 'post', ?, 'wps_1', ?, '台灯', ?, ?)",
          id,
          `target_${id}`,
          reason,
          NOW,
          triggered,
        );
      ['about_me', 'privacy', 'sexual', 'threat', 'harassment', 'scam', 'cheating', 'spam', 'rumour', 'other'].forEach((reason, i) => report(`wrp_${i}`, reason, i % 2));
      expect(() => report('wrp_x', 'boring')).toThrow(/CHECK constraint/);
      expect(() => report('wrp_y', 'spam', 2)).toThrow(/CHECK constraint/);
      expect(d1.rows("SELECT status, triggered_hide FROM wall_reports WHERE id = 'wrp_0'")).toEqual([{ status: 'open', triggered_hide: 0 }]);
      d1.rows("INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, created_at) VALUES ('wac_1', 'm1', 'move_post', 'post', 'wps_1', 'wps_1', ?)", NOW);
      expect(() => d1.rows("INSERT INTO wall_actions (id, actor_id, action, created_at) VALUES ('wac_2', 'm1', 'delete_post', ?)", NOW)).toThrow(/CHECK constraint/);
    });

    it('walks the whole feed and one category by their indexes, and sweeps uploads by age', () => {
      const plan = (sql: string, params: unknown[] = []) => d1.explain({ sql, params }).join('\n');
      const all = plan("SELECT id FROM wall_posts WHERE status = 'published' AND deleted_at IS NULL AND pinned_at IS NULL ORDER BY feed_at DESC, id DESC LIMIT 21");
      expect(all).toMatch(/USING INDEX wall_posts_feed/);
      expect(all).not.toMatch(/TEMP B-TREE/);
      const one = plan("SELECT id FROM wall_posts WHERE category = ? AND status = 'published' AND deleted_at IS NULL ORDER BY feed_at DESC, id DESC LIMIT 21", ['market']);
      expect(one).toMatch(/USING INDEX wall_posts_category_feed/);
      expect(one).not.toMatch(/TEMP B-TREE/);
      const stale = plan('SELECT object_key FROM wall_uploads WHERE created_at < ? ORDER BY created_at LIMIT 100', [NOW]);
      expect(stale).toMatch(/wall_uploads_created/);
      expect(stale).not.toMatch(/TEMP B-TREE/);
      // Every report asks whether a moderator cleared its item before; wall_actions_target answers without a scan.
      // 每次投诉都会询问管理员此前是否处理过这条内容；wall_actions_target 无需扫描即可回答。
      const cleared = plan(
        "SELECT 1 FROM wall_actions WHERE target_type = ? AND target_id = ? AND action IN ('approve_post', 'restore_post', 'restore_comment', 'dismiss_reports')",
        ['post', 'wps_1'],
      );
      expect(cleared).toMatch(/USING COVERING INDEX wall_actions_target/);
    });
  });
});

describe.skipIf(!sqlite)('migration 0022 (wall v2 backfill)', () => {
  const OLD_POST = 'INSERT INTO wall_posts (id, author_id, client_id, body, to_line, theme, status, hold_reason, created_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
  const minute = (n: number) => new Date(Date.parse(NOW) + n * 60_000).toISOString();

  it('follows 0021 in order', () => {
    const names = migrationFiles().map((migration) => migration.name);
    expect(names.indexOf('0022_wall_v2_backfill.sql')).toBe(names.indexOf('0021_wall_v2.sql') + 1);
  });

  it('brings posts the v1 Worker wrote after 0021 into 最新 on the page they belong to, and their reasons into the holds', async () => {
    const d1 = createSqliteD1({ migrate: false });
    try {
      d1.migrate({ to: 21 });
      member(d1, 'm1');
      // 30 posts the v2 Worker wrote, one a minute.
      // v2 Worker 写入的 30 条帖子，每分钟一条。
      for (let i = 0; i < 30; i += 1) {
        d1.rows(
          `INSERT INTO wall_posts (id, author_id, client_id, body, theme, status, created_at, published_at, feed_at)
           VALUES (?, 'm1', ?, '表白', 'plum', 'published', ?, ?, ?)`,
          `wps_v2_${i.toString().padStart(2, '0')}`,
          `cid_v2_${i}`,
          minute(i),
          minute(i),
          minute(i),
        );
      }
      // What the v1 Worker wrote between the migration and the deploy: a post published at once (newest, so page 1),
      // a held post it approved later with an older publish time (page 2), and a post it still holds.
      // v1 Worker 在迁移与部署之间写入的内容：一条立即发布的帖子（最新，因此在第 1 页），一条后来由它通过审核、发布时间较早的帖子（第 2 页），
      // 以及一条仍在等待审核的帖子。
      d1.rows(OLD_POST, 'wps_v1_new', 'm1', 'cid_v1_1', '新的', null, 'plum', 'published', null, minute(40), minute(40));
      d1.rows(OLD_POST, 'wps_v1_old', 'm1', 'cid_v1_2', '旧的', null, 'plum', 'pending', 'review', minute(0), null);
      d1.rows("UPDATE wall_posts SET status = 'published', published_at = ? WHERE id = 'wps_v1_old'", minute(5));
      d1.rows(OLD_POST, 'wps_v1_held', 'm1', 'cid_v1_3', '加我 abc_12345', null, 'plum', 'pending', 'contact', minute(41), null);
      // A post 擦亮 by the v2 Worker keeps its own feed time.
      // v2 Worker 擦亮过的帖子保留自己的排序时间。
      d1.rows('UPDATE wall_posts SET feed_at = ? WHERE id = ?', minute(50), 'wps_v2_00');

      const walk = async () => {
        const first = await listWallLatest(d1.db, 'reader', { category: null, open: false, now: minute(60) }, null);
        const second = first.nextCursor ? await listWallLatest(d1.db, 'reader', { category: null, open: false, now: minute(60) }, first.nextCursor) : null;
        return { first: first.posts.map((post) => post.id), second: second?.posts.map((post) => post.id) ?? [] };
      };
      // Before 0022 neither shows on any page: a NULL feed time sorts last and never passes the page cursor.
      // 执行 0022 之前，两条都不会出现在任何一页：NULL 排序时间排在最后，也永远无法通过分页游标。
      const lost = await walk();
      expect([...lost.first, ...lost.second]).toHaveLength(30);
      expect([...lost.first, ...lost.second]).not.toContain('wps_v1_old');
      expect([...lost.first, ...lost.second]).not.toContain('wps_v1_new');

      d1.migrate({ from: 22 });
      const found = await walk();
      expect(found.first).toHaveLength(20);
      expect(found.first.slice(0, 2)).toEqual(['wps_v2_00', 'wps_v1_new']);
      expect(found.second).toContain('wps_v1_old');
      expect(found.second).not.toContain('wps_v1_new');
      expect(new Set([...found.first, ...found.second]).size).toBe(32);
      expect(d1.rows("SELECT feed_at FROM wall_posts WHERE id IN ('wps_v1_old', 'wps_v1_held', 'wps_v2_00') ORDER BY id")).toEqual([
        { feed_at: null },
        { feed_at: minute(5) },
        { feed_at: minute(50) },
      ]);
      expect(d1.rows('SELECT post_id, reason FROM wall_post_holds ORDER BY post_id')).toEqual([{ post_id: 'wps_v1_held', reason: 'contact' }]);

      // Running it again changes nothing, and a post that already has holds keeps exactly those.
      // 再执行一次不会改变任何东西；已经有审核原因的帖子只保留原有的那些。
      d1.rows("INSERT INTO wall_post_holds (post_id, reason) VALUES ('wps_v1_held', 'link')");
      const rows = d1.rows('SELECT id, feed_at FROM wall_posts ORDER BY id');
      d1.exec(migrationFiles().find((migration) => migration.name === '0022_wall_v2_backfill.sql')?.sql ?? '');
      expect(d1.rows('SELECT id, feed_at FROM wall_posts ORDER BY id')).toEqual(rows);
      expect(d1.rows('SELECT post_id, reason FROM wall_post_holds ORDER BY post_id, reason')).toEqual([
        { post_id: 'wps_v1_held', reason: 'contact' },
        { post_id: 'wps_v1_held', reason: 'link' },
      ]);
    } finally {
      d1.close();
    }
  });
});

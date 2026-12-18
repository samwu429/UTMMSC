import { describe, expect, it } from 'vitest';
import { WALL_PUSH_COPY, wallCommentPushPayload, wallDecisionPushPayload, wallPostUrl, wallTag } from './wall-payloads';

const BASE = 'https://utmmsc.com/UTMMSC/';

describe('wall push payloads', () => {
  it('opens the post at the comment, under one tag per post', () => {
    expect(wallTag('wps_1')).toBe('wall:wps_1');
    expect(wallPostUrl('https://utmmsc.com/UTMMSC', 'wps_1')).toBe('https://utmmsc.com/UTMMSC/discover/wall/wps_1');
    expect(wallPostUrl(BASE, 'wps_1', 'wcm_1')).toBe('https://utmmsc.com/UTMMSC/discover/wall/wps_1?comment=wcm_1');
  });

  it('says 有人 for an anonymous comment and names only a signed one', () => {
    const anonymous = wallCommentPushPayload({ postId: 'wps_1', commentId: 'wcm_1', kind: 'comment', signedName: null, text: '加油', preview: true, baseUrl: BASE });
    expect(anonymous).toEqual({
      title: WALL_PUSH_COPY.title,
      body: '有人评论了你的表白：加油',
      tag: 'wall:wps_1',
      url: 'https://utmmsc.com/UTMMSC/discover/wall/wps_1?comment=wcm_1',
      kind: 'wall',
      postId: 'wps_1',
    });
    expect(wallCommentPushPayload({ postId: 'wps_1', commentId: 'wcm_1', kind: 'reply', signedName: '张三', text: '谢谢', preview: true, baseUrl: BASE }).body).toBe('张三回复了你：谢谢');
  });

  it('hides the name and the text when previews are off', () => {
    const hidden = wallCommentPushPayload({ postId: 'wps_1', commentId: 'wcm_1', kind: 'comment', signedName: '张三', text: '加油', preview: false, baseUrl: BASE });
    expect(hidden.title).toBe('表白墙');
    expect(hidden.body).toBe('你的表白有新动态');
    expect(JSON.stringify(hidden)).not.toContain('张三');
  });

  it('tells the author about a decision without the moderator', () => {
    expect(wallDecisionPushPayload({ postId: 'wps_1', decision: 'approved', reason: null, preview: true, baseUrl: BASE }).body).toBe(WALL_PUSH_COPY.approved);
    expect(wallDecisionPushPayload({ postId: 'wps_1', decision: 'rejected', reason: '含有隐私', preview: true, baseUrl: BASE }).body).toBe('你的表白未通过审核：含有隐私');
    expect(wallDecisionPushPayload({ postId: 'wps_1', decision: 'rejected', reason: '含有隐私', preview: false, baseUrl: BASE }).body).toBe('你的表白有新动态');
  });

  it('cuts a long body', () => {
    const long = wallCommentPushPayload({ postId: 'p', commentId: 'c', kind: 'comment', signedName: null, text: '字'.repeat(400), preview: true, baseUrl: BASE });
    expect(long.body.length).toBeLessThanOrEqual(160);
    expect(long.body.endsWith('…')).toBe(true);
  });
});

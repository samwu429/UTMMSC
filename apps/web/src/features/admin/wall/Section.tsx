import { Navigate, useLocation, useMatch, useSearchParams } from 'react-router-dom';
import { useSessionStore } from '../../../shared/session/store';
import { SplitView } from '../layout/SplitView';
import { ADMIN_HOME, sectionPath } from '../sections';
import { readWallTab, wallTabsFor } from './wallAccess';
import { WallItemDetail } from './WallItemDetail';
import { WallLogPanel, WallMutesPanel, WallSettingsPanel } from './WallPanels';
import { WallQueueList } from './WallQueueList';
import { isQueueTab, isWallTarget, targetKey, wallListPath } from './wallQueue';

/**
 * /admin/wall/*: 表白墙. The tabs (?tab=pending|reports|hidden|mutes|log|settings) follow the viewed role: moderators
 * see the three queues, mutes, the log and the settings; the audit vice president sees only the log and lands on
 * it. A queue item opens at /admin/wall/post/:id or /admin/wall/comment/:id, side by side with its list from 1280px.
 * Any other address under it goes back to the list.
 * /admin/wall/*：表白墙。各个标签（?tab=pending|reports|hidden|mutes|log|settings）按当前视角的身份显示：管理员能看到三个队列、禁言、
 * 操作记录和设置；监督审计副主席只能看到操作记录，并直接进入它。队列中的条目在 /admin/wall/post/:id 或 /admin/wall/comment/:id 打开，
 * 从 1280px 起与列表并排显示。其下的其他地址回到列表。
 */
export function WallSection() {
  const role = useSessionStore((s) => s.member?.role ?? 'student');
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const base = sectionPath('wall');
  const match = useMatch(`${base}/:type/:id`);
  const tabs = wallTabsFor(role);
  const tab = readWallTab(params.get('tab'), tabs);
  if (!tab) return <Navigate to={ADMIN_HOME} replace />;

  const atList = pathname === base || pathname === `${base}/`;
  const type = match?.params.type;
  const targetType = isQueueTab(tab) && isWallTarget(type) ? type : null;
  const id = targetType ? (match?.params.id ?? null) : null;
  if (!atList && !id) return <Navigate to={wallListPath(tab)} replace />;

  if (tab === 'mutes') return <WallMutesPanel tabs={tabs} />;
  if (tab === 'log') return <WallLogPanel tabs={tabs} />;
  if (tab === 'settings') return <WallSettingsPanel tabs={tabs} />;
  return (
    <SplitView
      detailOpen={id !== null}
      list={<WallQueueList key={tab} tab={tab} tabs={tabs} selectedKey={targetType && id ? targetKey(targetType, id) : null} />}
      detail={targetType && id ? <WallItemDetail key={`${tab}:${targetType}:${id}`} tab={tab} targetType={targetType} id={id} /> : null}
    />
  );
}

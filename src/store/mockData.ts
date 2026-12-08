import type {
  ActivityEntry,
  AgentStatus,
  ArtifactRef,
  ChatMessage,
  FeedEdition,
  GoalItem,
  IdeaCard,
  PermissionGrant,
} from '@/src/types/muse';

const now = new Date().toISOString();

// Staggered timestamps so the transcript renders realistic time dividers.
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export const mockStatus: AgentStatus = {
  state: 'working',
  statusText: '正在比价机票 · 后台 2 项任务',
  activeTaskCount: 2,
  pendingApprovalCount: 1,
};

export const mockMessages: ChatMessage[] = [
  { id: 'm1', threadId: 'main', role: 'user', kind: 'text', content: '帮我把这周的开销整理一下', createdAt: minutesAgo(42) },
  {
    id: 'm2', threadId: 'main', role: 'agent', kind: 'tool_progress',
    content: '已查阅 Gmail 与日历 · 3 步', createdAt: minutesAgo(41),
    toolSteps: [
      { id: 's1', label: '读取账单邮件', status: 'done' },
      { id: 's2', label: '匹配日历行程', status: 'done' },
      { id: 's3', label: '生成分类汇总', status: 'running' },
    ],
  },
  {
    id: 'm3', threadId: 'main', role: 'agent', kind: 'text',
    content: '我已经找到 12 笔本周开销，正在生成可交互的开支追踪表。', createdAt: minutesAgo(41),
  },
  {
    id: 'm4', threadId: 'main', role: 'agent', kind: 'browser_live', createdAt: minutesAgo(40),
    browserLive: {
      sessionId: 'b1', url: 'https://amctheatres.com', domain: 'amctheatres.com',
      stepCaption: '正在选择周六晚 19:30 的中间座位…', isLive: true,
    },
  },
  {
    id: 'm5', threadId: 'main', role: 'agent', kind: 'approval_request', createdAt: minutesAgo(18),
    approval: {
      approvalId: 'a1', actionType: 'calendar_write', serviceName: 'Google Calendar',
      title: '批准修改周六日程', riskLevel: 'medium',
      details: [
        { label: '事项', value: '电影《沙丘 3》' },
        { label: '时间', value: '周六 19:30–22:10' },
        { label: '地点', value: 'amctheatres.com · 3 号厅' },
      ],
      allowedScopes: ['once', 'task', 'always'], selectedScope: 'once', status: 'pending',
    },
  },
  {
    id: 'm6', threadId: 'main', role: 'agent', kind: 'artifact_card', createdAt: minutesAgo(17),
    content: '已生成可交互的开支追踪器。',
    artifact: {
      id: 'art1', title: '2026 Q4 家庭开支追踪器', type: 'interactive_web',
      summary: '按类别汇总本周开销，支持继续对话修改。', updatedAt: now,
    },
  },
  {
    id: 'm7', threadId: 'main', role: 'agent', kind: 'proactive_notice',
    content: '快递已进入派送阶段，预计今天 18:00 前送达。', createdAt: minutesAgo(2),
    isProactive: true, proactiveSource: '目标：等待新设备',
  },
];

export const mockIdeas: IdeaCard[] = [
  { id: 'i1', title: '跟进上周取消航班的退款进度', description: '读取邮箱与航司通知，汇总退款状态并提醒你。', category: 'daily', isDaily: true, contextHint: '基于你的日历与邮箱', promptToRun: '帮我跟进航班退款' },
  { id: 'i2', title: '整理本周订阅与账单', description: '识别自动续费项目，标出可取消的订阅。', category: 'finance', contextHint: '基于你的信用卡账单', promptToRun: '整理本周订阅' },
  { id: 'i3', title: '为周末准备一份徒步清单', description: '结合天气与已有装备，生成打包清单。', category: 'daily', isDaily: true, contextHint: '基于天气与日历', promptToRun: '生成本周徒步清单' },
  { id: 'i4', title: '把会议纪要转成待办', description: '提取上周会议纪要里的行动项并分配到目标。', category: 'productivity', contextHint: '基于 Notion 会议记录', promptToRun: '提取会议待办' },
  { id: 'i5', title: '关注常买商品降价', description: '盯住购物车里的商品，降价时主动通知你。', category: 'shopping', contextHint: '基于你的购物记录', promptToRun: '帮我盯着购物车' },
];

export const mockGoals: GoalItem[] = [
  { id: 'g1', title: '准备秋季日本旅行', progress: 60, status: 'active', scheduleLabel: '每周日 10:00 自动检查', steps: [{ id: 'gs1', text: '确定日期与城市', done: true }, { id: 'gs2', text: '比价机票', done: true }, { id: 'gs3', text: '预订酒店', done: false }, { id: 'gs4', text: '整理行程单', done: false }], linkedArtifactIds: ['art1'] },
  { id: 'g2', title: '半程马拉松训练', progress: 35, status: 'needs_input', scheduleLabel: '每天 07:00 推送训练', steps: [{ id: 'gs5', text: '制定 12 周计划', done: true }, { id: 'gs6', text: '确认周末长跑时间', done: false }], linkedArtifactIds: [] },
  { id: 'g3', title: '整理季度报销', progress: 100, status: 'completed', steps: [{ id: 'gs7', text: '归集票据', done: true }, { id: 'gs8', text: '提交表格', done: true }], linkedArtifactIds: ['art1'] },
];

export const mockFeed: FeedEdition[] = [
  { id: 'f1', title: '早安简报 · 今天', editionLabel: '08:00', summaryBullets: ['东京未来 3 小时无雨', '2 个包裹在途，1 个今日送达', '日历里有 3 场会议'], isRead: false, createdAt: now },
  { id: 'f2', title: '本周订阅与账单审计', editionLabel: '周日 20:00', summaryBullets: ['发现 2 项重复订阅', '本月支出比上月低 12%'], isRead: true, createdAt: now },
];

export const mockArtifacts: ArtifactRef[] = [
  { id: 'art1', title: '2026 Q4 家庭开支追踪器', type: 'interactive_web', summary: '按类别汇总本周开销', updatedAt: now },
  { id: 'art2', title: '日本旅行行程单', type: 'document', summary: '5 天 4 晚行程与交通', updatedAt: now },
  { id: 'art3', title: '月度报销表', type: 'spreadsheet', summary: 'Q4 报销明细', updatedAt: now },
];

export const mockActivities: ActivityEntry[] = [
  { id: 'ac1', label: '读取 Gmail 账单邮件', detail: '找到 8 月 12 笔交易', at: now, status: 'done' },
  { id: 'ac2', label: '比价机票', detail: '正在检查 3 家平台', at: now, status: 'running' },
  { id: 'ac3', label: '等待日程审批', detail: '周六 19:30 电影日程', at: now, status: 'waiting' },
];

export const mockPermissions: PermissionGrant[] = [
  { id: 'p1', service: 'Gmail', scope: '仅读取', duration: '持续有效' },
  { id: 'p2', service: 'Notion', scope: '仅读取', duration: '持续有效' },
];

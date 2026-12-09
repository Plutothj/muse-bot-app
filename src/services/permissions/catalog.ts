/**
 * Unified catalog of every Android/device permission Muse relies on.
 *
 * Every surface (Onboarding, Android Permission Matrix, Pre-Permission Primer,
 * Stepper Wizard, Sensing Settings, Chat PermissionCard) reads metadata, copy,
 * privacy guarantees and system-page walkthrough steps from this single file.
 */

export type PermissionKey =
  | 'post_notifications'
  | 'location'
  | 'calendar'
  | 'battery'
  | 'motion'
  | 'health'
  | 'notification_listener'
  | 'usage'
  | 'contacts'
  | 'microphone'
  | 'camera'
  | 'accessibility'
  | 'comms'
  | 'call_log'
  | 'photos';

/** Legacy key persisted in older chat cards before notification split. */
export type LegacyPermissionKey = PermissionKey | 'notifications';

export type PermissionTier = 'essential' | 'context' | 'advanced';

export type PermissionKind = 'runtime' | 'health' | 'settings';

export type PermissionStatus =
  | 'granted'
  | 'partial'
  | 'denied'
  | 'blocked'
  | 'unavailable';

export type PermissionIconName =
  | 'bell'
  | 'map-pin'
  | 'calendar'
  | 'battery'
  | 'footprints'
  | 'heart'
  | 'bell-ring'
  | 'clock'
  | 'users'
  | 'mic'
  | 'camera'
  | 'smartphone'
  | 'phone'
  | 'phone-missed'
  | 'image';

export type PermissionMeta = {
  key: PermissionKey;
  title: string;
  shortTitle: string;
  description: string;
  tier: PermissionTier;
  kind: PermissionKind;
  icon: PermissionIconName;
  /** Plain-language explanation shown inside the Pre-Permission Primer. */
  whyNeeded: string;
  /** Concrete Jarvis scenarios unlocked once granted. */
  unlocks: string[];
  /** Clear privacy boundary promise shown before asking the OS. */
  privacyPromise: string;
  /** Concrete step-by-step instructions when the user lands in Android Settings. */
  settingsSteps?: string[];
  /** Android 13+ sideloaded APK "受限设置" unlock hint for accessibility / notification listener. */
  restrictedSettingsHint?: string;
  /** Whether this permission is recommended during the guided setup wizard. */
  inQuickWizard?: boolean;
};

export const TIER_META: Record<
  PermissionTier,
  { title: string; subtitle: string; badge: string }
> = {
  essential: {
    title: '基础触达与定位',
    subtitle: '开启后 Muse 才能主动提醒、感知你所在位置并保持后台在线',
    badge: '推荐必开',
  },
  context: {
    title: '生活情境感知',
    subtitle: '连接日程、步数、健康与语音，让管家更懂你当下状态',
    badge: '按需开启',
  },
  advanced: {
    title: '深度控机与通信',
    subtitle: '跨 App 自动化、未接来电与短信拨号，执行前均受硬审批保护',
    badge: '进阶可选',
  },
};

export const PERMISSION_CATALOG: PermissionMeta[] = [
  // --- Essential -----------------------------------------------------------
  {
    key: 'post_notifications',
    title: '允许发送通知',
    shortTitle: '通知提醒',
    description: '后台回复到达、待审批提醒、出门带伞与日程预警',
    tier: 'essential',
    kind: 'runtime',
    icon: 'bell',
    whyNeeded: '当你切出 Muse 或锁屏时，回复完成、高危操作审批卡、离家降雨提醒都需要通过系统通知第一时间送达。',
    unlocks: ['切到别的 App 也能收到回复横幅', '锁屏直接点击批准/拒绝高危操作', '离家降雨与日程临近主动提醒'],
    privacyPromise: '所有通知按 5 个独立通道分级，夜间勿扰时段仅紧急事项触达，随时可一键静音。',
    settingsSteps: ['在打开的系统「通知」页面中，开启「允许通知」总开关', '返回 Muse 即可生效'],
    inQuickWizard: true,
  },
  {
    key: 'location',
    title: '位置与地理围栏',
    shortTitle: '位置感知',
    description: '识别你在家/公司/外出、查附近地点、离家降雨与到家取件提醒',
    tier: 'essential',
    kind: 'runtime',
    icon: 'map-pin',
    whyNeeded: '位置是生活管家的基础信号。先授予「使用时允许」即可实时定位与搜附近；若需离家/到家自动提醒，再升级为「始终允许」。',
    unlocks: ['直接回答「我在哪 / 附近吃什么 / 去公司多久」', '离家自动查未来 2 小时降雨并提醒带伞', '到家/进超市自动弹出快递取件码或采购清单'],
    privacyPromise: '采用原生低功耗距离过滤与围栏唤醒，绝不后台持续轮询 GPS；可随时切回「仅城市」或「隐身模式」。',
    settingsSteps: [
      '在系统应用权限页点「位置信息」',
      '选择「始终允许」（支持离家/到家自动提醒）或「仅在使用中允许」',
      '建议同时开启「使用精确位置」开关，完成后返回 Muse',
    ],
    inQuickWizard: true,
  },
  {
    key: 'calendar',
    title: '系统日历读写',
    shortTitle: '系统日历',
    description: '核对会议冲突、反推出发时间、帮你在系统日历写入提醒',
    tier: 'essential',
    kind: 'runtime',
    icon: 'calendar',
    whyNeeded: '读取本地与同步日历后，Muse 才能知道你是否在开会（避免打扰）、算好路程提前叫你出门，并帮你落地日程。',
    unlocks: ['开会中自动静音不打扰', '结合实时路况提醒何时出门', '一句话创建带双提醒的日程'],
    privacyPromise: '仅按需读取近期日程摘要；修改或删除已有重要日程前必须经你点审批卡确认。',
    settingsSteps: ['在系统权限页点「日历」并选择「允许」', '返回 Muse 自动同步近期日程'],
    inQuickWizard: true,
  },
  {
    key: 'battery',
    title: '忽略电池优化',
    shortTitle: '后台保活',
    description: '防止锁屏后云端连接与位置围栏被系统强杀',
    tier: 'essential',
    kind: 'settings',
    icon: 'battery',
    whyNeeded: '安卓系统会在切后台几分钟后冻结网络与定位任务。加入电池白名单后，云端指令、后台回复与围栏提醒才能稳定到达。',
    unlocks: ['后台实时接收云端任务与审批通知', '移动位置与围栏状态不中断', '定时简报与早晚提醒准时送达'],
    privacyPromise: 'Muse 仅维持极轻量 WebSocket 心跳与事件驱动监听，不跑高频定位或后台挖矿式轮询。',
    settingsSteps: [
      '在弹出的系统对话框中点「允许」',
      '若跳转到应用详情页，请点「电池」→ 选择「不受限制 / 无限制」',
      '完成后按返回键回到 Muse',
    ],
    inQuickWizard: true,
  },

  // --- Context -------------------------------------------------------------
  {
    key: 'motion',
    title: '运动与步数识别',
    shortTitle: '运动步数',
    description: '识别步行、跑步、驾车与今日步数，驱动久坐提醒与目标打卡',
    tier: 'context',
    kind: 'runtime',
    icon: 'footprints',
    whyNeeded: '调用系统低功耗计步协处理器识别运动状态与每日步数，驾车时自动免打扰，跑步后自动更新你的运动目标。',
    unlocks: ['驾车中自动静音防打扰', '实时今日步数与久坐轻提醒', '运动目标自动记录进度'],
    privacyPromise: '使用系统硬件计步器，耗电接近零；仅上报状态摘要与今日步数，不上传原始加速度流。',
    settingsSteps: ['在系统权限页点「健身运动 / 身体活动」并选择「允许」', '返回 Muse 生效'],
    inQuickWizard: true,
  },
  {
    key: 'health',
    title: '健康数据（Health Connect）',
    shortTitle: '健康数据',
    description: '读取昨晚睡眠、静息心率、步数与 HRV，自动调节提醒强度',
    tier: 'context',
    kind: 'health',
    icon: 'heart',
    whyNeeded: '通过 Android 官方 Health Connect 只读你的睡眠与心率摘要。昨晚没睡好时，早安简报会自动放柔语气并建议午休。',
    unlocks: ['睡眠不足时自动降低任务催促强度', '早安简报汇总昨晚睡眠与静息心率', '与三星健康等手环数据联动'],
    privacyPromise: '仅申请 4 项只读权限，绝不写入或修改健康记录；原始记录留在本机，只传日级简短摘要。',
    settingsSteps: [
      '在打开的 Health Connect 页面找到「Muse」（若在首页请点「应用权限 → Muse」）',
      '打开「全部允许」（睡眠、静息心率、步数、心率变异性）',
      '国行三星用户：请确认「三星健康 → 设置 → Health Connect」已开启数据同步',
      '完成后返回 Muse 自动刷新状态',
    ],
  },
  {
    key: 'notification_listener',
    title: '通知使用权',
    shortTitle: '通知感知',
    description: '本地提取取件码与账单，支持不打开 App 直接在通知栏快捷回复',
    tier: 'context',
    kind: 'settings',
    icon: 'bell-ring',
    whyNeeded: '开启后 Muse 能在本地识别快递取件码、航班变动与账单通知，并在你审批后通过通知栏直接回复微信/Slack，全程不跳屏。',
    unlocks: ['到家自动提醒驿站取件码', '不打开聊天软件即可审批后静默回消息', '本地自动识别账单与行程变更'],
    privacyPromise: '所有通知文本仅在本机 L0 提取器过滤，验证码/登录码强制丢弃绝不上传、绝不自动回复。',
    settingsSteps: [
      '在打开的「设备和应用通知」列表中找到「Muse / Muse 通知感知」',
      '开启「允许访问通知」并在系统确认框点「允许」',
      '完成后返回 Muse 自动检测',
    ],
    restrictedSettingsHint:
      '如果「Muse」开关是灰色的（Android 13+ 受限设置）：请先点下方「去解锁受限设置」→ 进入应用信息页 → 点右上角「⋮」→「允许受限设置」，验证锁屏密码后再回来开启。',
  },
  {
    key: 'usage',
    title: '使用情况访问',
    shortTitle: '屏幕使用',
    description: '汇总今日各 App 前台使用时长，支持专注守护与熬夜轻提醒',
    tier: 'context',
    kind: 'settings',
    icon: 'clock',
    whyNeeded: '只在晚间复盘或你主动查询时聚合读取当日 Top 5 应用时长，帮你看清时间花在哪里。',
    unlocks: ['随时查询「今天刷了多久手机」', '深夜刷屏或久未休息时温和提醒', '晚安复盘附带专注时间总结'],
    privacyPromise: '仅汇总前 5 个应用的总分钟数，绝不采集逐秒操作记录或应用内浏览内容。',
    settingsSteps: [
      '在打开的「使用情况访问权限」列表中找到「Muse」',
      '打开「允许访问使用情况」开关',
      '返回 Muse 自动更新状态',
    ],
  },
  {
    key: 'contacts',
    title: '通讯录读取',
    shortTitle: '通讯录',
    description: '一句话联系某人时自动匹配真实手机号或邮箱，避免发错人',
    tier: 'context',
    kind: 'runtime',
    icon: 'users',
    whyNeeded: '当你说「给老王发短信说我晚到十分钟」时，Muse 需要先从通讯录检索准确号码并给你确认，绝不靠记忆瞎猜号码。',
    unlocks: ['自然语言模糊找人（如「张医生」「老王」）', '重名联系人自动弹出选择卡消歧', '发短信/拨号自动带出准确号码'],
    privacyPromise: '只在你发起查询时按需匹配，号码经本机隐私护盾脱敏后再传给模型，绝不批量上传整本通讯录。',
    settingsSteps: ['在系统权限页点「通讯录」并选择「允许」', '返回 Muse 生效'],
  },
  {
    key: 'microphone',
    title: '麦克风与语音',
    shortTitle: '麦克风',
    description: '输入框按住说话、沉浸式实时语音对话与语音唤醒',
    tier: 'context',
    kind: 'runtime',
    icon: 'mic',
    whyNeeded: '用于输入框按住说话转文字、全屏实时语音对话，以及可选的语音唤醒功能。',
    unlocks: ['输入框按住说话、边说边出字', '全屏低延迟实时语音管家模式', '可选语音唤醒免手操作'],
    privacyPromise: '仅在你按住麦克风、开启语音模式或主动打开唤醒词开关时录音，不会后台静默监听。',
    settingsSteps: ['在系统权限页点「麦克风」并选择「仅在使用中允许」', '返回 Muse 即可语音对话'],
  },
  {
    key: 'camera',
    title: '相机拍照',
    shortTitle: '相机',
    description: '在对话里直接拍账单、路牌、菜单或停车位交给 Muse 识别',
    tier: 'context',
    kind: 'runtime',
    icon: 'camera',
    whyNeeded: '用于输入框「+ → 拍照」直接拍摄眼前事物提问、记账或保存停车位照片。',
    unlocks: ['随手拍收据自动记账', '拍菜单/外文路牌即时翻译解析', '拍照记录地库停车位编号'],
    privacyPromise: '仅在你主动点击拍照按钮时调起相机，照片只用于当前对话。',
    settingsSteps: ['在系统权限页点「相机」并选择「仅在使用中允许」', '返回 Muse 即可拍照'],
  },

  // --- Advanced ------------------------------------------------------------
  {
    key: 'accessibility',
    title: '无障碍服务',
    shortTitle: '跨 App 自动化',
    description: '代操作无开放 API 的 App（点单/打车/查单），密码支付原生硬拦截',
    tier: 'advanced',
    kind: 'settings',
    icon: 'smartphone',
    whyNeeded: '对于没有开放接口的日常 App，无障碍引擎可以读取当前界面结构并替你点击填写，执行期间屏幕顶部常驻红色「急停」按钮。',
    unlocks: ['跨 App 替你完成点单、加购、填表等重复操作', '执行期间顶部悬浮「急停」条随时一键接管'],
    privacyPromise: '原生安全护栏写死拦截银行/支付/密码键盘/系统安装器界面，敏感操作必须由你本人点击。',
    settingsSteps: [
      '在打开的「无障碍」页面，点「已安装的应用程序 / 已下载的应用」',
      '找到并点进「Muse 自动化」，打开开关并在系统提示中点「允许」',
      '完成后返回 Muse 自动检测',
    ],
    restrictedSettingsHint:
      '如果「Muse 自动化」是灰色的无法点击（Android 13+ 侧载受限设置）：请先点下方「去解锁受限设置」→ 在应用信息页点右上角「⋮」→「允许受限设置」，解锁后再回到无障碍页面开启。',
  },
  {
    key: 'comms',
    title: '短信与直接拨号',
    shortTitle: '短信与拨号',
    description: '经你审批确认后直接发出短信或呼出电话（不开也可降级预填）',
    tier: 'advanced',
    kind: 'runtime',
    icon: 'phone',
    whyNeeded: '开启后，你在审批卡点批准即可直接发送短信或一键呼出；即使不开，Muse 也能自动打开系统短信/拨号盘并帮你填好号码和内容。',
    unlocks: ['审批通过后一键直发短信', '审批通过后直接呼出并可选免提', '未授权时自动降级打开系统短信/拨号盘预填'],
    privacyPromise: '发短信与拨号强制逐次高危审批（禁止“同类自动允许”），原生层硬拦截 110/119/120 等紧急号与付费短号。',
    settingsSteps: ['在系统权限页分别允许「短信」和「电话」权限', '返回 Muse 生效'],
  },
  {
    key: 'call_log',
    title: '通话记录与通话状态',
    shortTitle: '通话感知',
    description: '整理未接来电起草回电，且在你接打电话时自动静音勿扰',
    tier: 'advanced',
    kind: 'runtime',
    icon: 'phone-missed',
    whyNeeded: '一方面检测你是否正在通话中（通话时强制静音不打扰），另一方面在你询问或挂断后帮你整理未接来电并起草回复。',
    unlocks: ['通话中自动静默所有主动提醒', '一键查询最近未接来电', '挂断后快速起草回电或短信'],
    privacyPromise: '通话记录仅在你主动调用工具时本地读取，绝不后台定时扫描或批量上传。',
    settingsSteps: ['在系统权限页允许「通话记录」与「电话」权限', '返回 Muse 生效'],
  },
  {
    key: 'photos',
    title: '最近截图识别',
    shortTitle: '最近截图',
    description: '只读取最新一张截图并在本机离线 OCR，原图不上传云端',
    tier: 'advanced',
    kind: 'runtime',
    icon: 'image',
    whyNeeded: '当你说「帮我看看刚截的图」时，Muse 会查找最新一张截屏并在手机端离线提取文字，也可直接通过系统「分享」给 Muse 而无需开此权限。',
    unlocks: ['一句话解析刚刚截取的账单/行程/聊天图', '全程本机 ML Kit 离线 OCR 识别'],
    privacyPromise: '绝不扫描或上传全量相册；只读取最新一张截图并仅在本机提取文字，也支持 Android 14+「仅允许所选照片」。',
    settingsSteps: ['在系统权限页点「照片和视频」并选择「全部允许」或「仅允许所选照片」', '返回 Muse 生效'],
  },
];

export const PERMISSION_BY_KEY: Record<PermissionKey, PermissionMeta> = Object.fromEntries(
  PERMISSION_CATALOG.map((item) => [item.key, item]),
) as Record<PermissionKey, PermissionMeta>;

/** Back-compat: older persisted permission cards used `'notifications'` for notification listener. */
export function normalizePermissionKey(key: LegacyPermissionKey): PermissionKey {
  if (key === 'notifications') return 'notification_listener';
  return key;
}

export function permissionsByTier(tier: PermissionTier): PermissionMeta[] {
  return PERMISSION_CATALOG.filter((item) => item.tier === tier);
}

/** Ordered list used by the step-by-step setup wizard. */
export const WIZARD_ORDER: PermissionKey[] = [
  'post_notifications',
  'location',
  'calendar',
  'battery',
  'motion',
  'health',
  'notification_listener',
  'contacts',
  'microphone',
];

/** Subset shown on Onboarding Step 3 — concise, high-value, non-overwhelming. */
export const ONBOARDING_PERMISSION_KEYS: PermissionKey[] = [
  'post_notifications',
  'location',
  'calendar',
  'motion',
  'battery',
];

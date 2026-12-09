# Muse App（Android 版）— 通知系统 UI 与桌面卡片（Widget）完整设计工程规范

> **文档定位**：本文档定义 Muse Android 客户端在 **App 外部触达层**（系统通知栏、锁屏、应用内悬浮横幅、Android 桌面小组件）的完整 UI 规范、差异化视觉矩阵、交互闭环与工程实现方案。
> **关联基线**：严格遵循 `FINAL_ARCHITECTURE_LOCK_IN.md` 与 `APPLE_GRADE_UI_POLISH_SPEC.md` 的视觉与技术定案（Android Only / Expo SDK 58 / RN 0.88.1 / New Architecture / Liquid Glass 极简美学 / 全局零重黑按钮 / 零系统 Emoji 充当 UI 图标）。

## 1. 设计总纲与防打扰原则

### 1.1 视觉基因（与 App 内 100% 统一）

* **品牌主色**：Muse 蓝 `#007AFF → #2563EB`（主操作与焦点强调），浅蓝底 `#EBF3FF` / 字 `#0064E0`（次级胶囊与选中态）。

* **语义强调色**：

  * 审批 / 需确认：琥珀金 `#D97706`（浅底 `#FEF3C7`）

  * 实时任务 / 进行中：Muse 蓝 `#2563EB`（浅底 `#EBF3FF`）

  * 完成 / 已批准 / 健康状态：翡翠绿 `#10B981`（浅底 `#ECFDF5`）

  * 异常 / 紧急止损：珊瑚红 `#EF4444`（浅底 `#FEF2F2`）

* **材质与边界**：

  * 浅色模式：纯白 `#FFFFFF` / 极淡冷灰 `#F8FAFC` 背景 + `0.5dp` 极细边框（`rgba(15, 23, 42, 0.08)`）。

  * 深色模式：纯黑 `#000000` / 炭黑 `#14161B` 背景 + `0.5dp` 极细边框（`rgba(255, 255, 255, 0.12)`）。

* **图标铁律**：

  * 状态栏小图标（`SmallIcon`）必须为纯白单色透明底矢量 `VectorDrawable`（`ic_stat_muse.xml`，简洁的 Muse 轮廓），禁止使用彩色 PNG（Android 会将其渲染成实心白块）。

  * 通知正文与桌面卡片中**严禁使用系统 Emoji（如 ✨📱🔔）替代功能图标**；通知大图标（`LargeIcon`）使用高精度 `MuseBall` 表情渲染图或对应业务矢量图；桌面卡片使用统一线性矢量图标（Lucide 风格）。

### 1.2 防打扰黄金法则（Silence Gate 分级）

Muse 是“懂分寸的私人助理”，不是轰炸用户的营销 App：

1. **只有两类通知允许响铃/弹窗（Heads-Up）**：① 需要用户拍板的 **HITL 高风险审批**；② 用户强关注的 **紧急日程/强时效提醒**。

2. **后台自主完成的小事一律静默**：自动归档、进度静默更新、常规摘要不响铃不震动，仅在下拉通知栏或桌面卡片优雅呈现。

3. **能不打开 App 就办完的，绝不强跳 App**：审批、回复、撤销、推迟提醒、勾选目标，全部支持在通知栏或桌面卡片**原地一键完成**。

## 2. 第一部分：通知系统分类与差异化 UI 规范

### 2.1 Android `NotificationChannel` 分级矩阵

App 首次启动时由原生模块一次性注册以下 5 个独立通道（允许用户在系统设置里按需单独静音）：

| Channel ID | 通道名称（用户可见） | Importance | 响铃 / 震动 | 锁屏显示 | 对应通知类型 | 
| ----- | ----- | ----- | ----- | ----- | ----- | 
| `muse_approval` | 需你批准的操作 | `IMPORTANCE_HIGH` | 轻脆提示音 + 短双震 | 显示标题，敏感参数可脱敏 | Type 1（HITL 审批） | 
| `muse_live_task` | 实时任务进度 | `IMPORTANCE_DEFAULT`（静默更新 `setOnlyAlertOnce(true)`） | 仅启动时轻震，更新静默 | 完整显示进度胶囊 | Type 2（实时任务 / Live Updates） | 
| `muse_chat` | Muse 消息与回复 | `IMPORTANCE_HIGH`（前台时转应用内横幅） | 清脆单音 | 支持隐藏正文 | Type 3（对话回复） | 
| `muse_proactive` | 主动提醒与简报 | `IMPORTANCE_DEFAULT`（非紧急降级为 `LOW`） | 默认无声或轻震 | 显示摘要 | Type 4（主动感知）、Type 5（简报）、Type 6（撤销提醒） | 
| `muse_daemon` | 后台守护服务 | `IMPORTANCE_MIN` | 永不响铃 / 永不震动 | 锁屏隐藏 | Type 7（前台常驻保活） | 

#### 提示音策略（内置专属音 × 系统默认音）

支持按通道自由混用 **App 内置提示音** 与 **系统默认提示音**，并在 App 设置页提供切换入口：

* **双模式配置**：
  * **内置专属音**：将 `1~2` 秒短音频（推荐 `.ogg` 或 `.wav`，单文件 `< 50KB`，文件名全小写无连字符）放入 `android/app/src/main/res/raw/`（如 `muse_approve.ogg`、`muse_chime.ogg`），创建 `NotificationChannel` 时绑定 `Uri.parse("android.resource://${packageName}/raw/muse_approve")` 与 `AudioAttributes.USAGE_NOTIFICATION`。
  * **系统默认音**：创建通道时不指定自定义 `sound`（默认即 `RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)`），自动跟随用户手机系统通知音。
* **默认推荐组合**：`muse_approval`（HITL 审批）默认配内置清脆双音 `muse_approve.ogg` 以区分普通微信消息；`muse_chat` 与 `muse_proactive` 默认跟随系统通知音（可选切换为内置轻柔水滴音 `muse_chime.ogg`）；`muse_live_task` 与 `muse_daemon` 保持静默。
* **Android 8+ 声音切换避坑规范（必读）**：
  * Android 系统一旦创建 `NotificationChannel`，即锁定该通道的 `sound` 属性，**代码重复调用 `createNotificationChannel()` 修改声音不会生效**。
  * 在 App 设置页切换「内置音 / 系统音 / 静音」时，统一采用 **模式后缀 Channel ID**（如 `muse_approval_custom` vs `muse_approval_system`）：切换时先 `deleteNotificationChannel(oldId)` 再创建新 ID 通道；同时在设置页提供「打开系统通道详情」入口（`Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS`），方便用户选用手机里任意自定义铃声。

### 2.2 7 大通知类型 × 差异化 UI 详解

#### Type 1：HITL 高风险审批通知（`approval_request`）

> **场景**：发微信/邮件前确认、修改日历、下单/订座、执行敏感设备操作。

* **视觉语义**：琥珀金（`#D97706`）左强调色，大图标为 **「期待/询问态」MuseBall**。

* **Android 原生样式**：`NotificationCompat.BigTextStyle` + 2 个无感后台 `Action` 按钮（绑定 `BroadcastReceiver`，不拉起 Activity）。

* **折叠态结构**：

  * 标题：`需批准 · 修改周六日程`

  * 正文：`电影《沙丘 3》· 周六 19:30–22:10`

* **展开态结构**：

  * 标题：`需批准 · 修改周六日程`

  * 多行结构化摘要（严格控制在 3–4 行，一眼看全风险点）：

    ```
    目标应用：Google Calendar
    变更内容：新增「电影《沙丘 3》」
    时间地点：周六 19:30–22:10 · AMC 3 号厅
    
    ```

  * 底部操作栏（最多 2 个动作，主次分明）：

    * **`批准执行`**（语义主动作 → 触发 `ACTION_APPROVE`）

    * **`拒绝`**（语义次动作 → 触发 `ACTION_REJECT`）

* **原地闭环反馈**：

  * 用户在锁屏或通知栏点击「批准执行」后，**不跳转打开 App**；`BroadcastReceiver` 立即通过 WebSocket / HTTP 回传 `{ approvalId, decision: 'approved' }`，并将该通知**原地静默刷新**为绿色「✓ 已批准 · Muse 正在执行」，3 秒后若进入长任务则无缝切换为 Type 2 实时进度通知。

  * 若审批已过期（后端超时），通知自动更新为「该审批已超时取消」并移除按钮。

#### Type 2：实时任务进度 / Live Updates 通知（`live_task_progress`）

> **场景**：云端浏览器比价/订票、多步 Sub-Agent 调研、Android 无障碍跨 App 跑腿、外卖/快递实时追踪。

* **视觉语义**：Muse 蓝（`#2563EB`）强调色，大图标为 **「专注/工作态」MuseBall**。

* **Android 样式（双版本适配）**：

  * **Android 16（API 36+）原生 Live Updates**：使用 `Notification.ProgressStyle`（`setStyledByProgress(false)` + 分段 `Segment` + 里程碑 `Point` + 状态栏胶囊 `setRequestPromotedOngoing(true)`）。锁屏与状态栏顶部直接呈现常驻进度胶囊（类似 iOS 灵动岛）。

  * **Android 12–15 优雅降级**：使用 `NotificationCompat.Builder.setProgress(100, progress, isIndeterminate)` + `setOngoing(true)` + `setOnlyAlertOnce(true)`，配合精简文本展示当前步骤。

* **UI 结构**：

  * 标题：`正在帮你订票 · 第 2/4 步`

  * 副标题/正文：`amctheatres.com · 正在筛选周六 19:30 中间排座位…`

  * 进度条：分段高亮（已完成段 `#2563EB`，当前段 `#60A5FA`，未完成段 `#E2E8F0`）

  * 底部操作栏：

    * **`查看画面`**（Deep Link 直达 Live Browser / 任务详情）

    * **`停止任务`**（后台直接发送 `cancel_run`，触发急停）

* **终态切换**：任务完成时取消 `setOngoing(false)`，进度条消失，原地转为完成态提示（如「✓ 座位已锁定，等待你确认支付」或切换为 Type 1 审批通知）。

#### Type 3：Muse 对话回复与直接回复（`chat_reply`）

> **场景**：App 在后台时，长思考任务（Deep Research / 复杂分析）完成回复，或 Muse 主动发起对话。

* **视觉语义**：Muse 蓝（`#007AFF`）强调色，保留对话亲近感。

* **Android 原生样式**：`NotificationCompat.MessagingStyle`（`Person` 设为 Muse + 圆形 `MuseBall` 头像）+ **`RemoteInput` 快捷回复**。

* **UI 结构**：

  * 左侧圆形 `MuseBall` 头像（按消息情绪动态匹配：开心/平静/提醒）

  * 展示最近最多 3 条连续气泡文本，自动按 `threadId` 分组（`setGroup("muse_chat_group")`）。

  * 底部操作栏：

    * **`直接回复`**（点击直接在通知栏弹出键盘输入，发送后原地追加一条“我：...”并显示“Muse 正在回复…”，全程不切出当前正在用的 App）

    * **`标为已读`**

* **隐私脱敏**：开启“锁屏隐私模式”时，锁屏仅显示「Muse 发来一条新消息」，解锁后才显示正文与 `RemoteInput`。

#### Type 4：主动感知与生活提醒（`proactive_insight`）

> **场景**：快递派送提醒、出发前降雨/拥堵预警、账单到期、地理围栏触发（到家/到公司）。

* **视觉语义**：柔和清爽，按来源打轻量标签（在 `setSubText()` 显示来源，如 `地理围栏` / `目标追踪` / `日程感知`）。

* **Android 原生样式**：`NotificationCompat.BigTextStyle`（正文控制在 2 行内，避免废话）。

* **UI 结构**：

  * 顶部 SubText：`主动提醒 · 目标：等待新设备`

  * 标题：`快递已进入派送阶段`

  * 正文：`顺丰速运预计今日 18:00 前送达公司前台，需要帮你记一条下班取件提醒吗？`

  * 底部场景化快捷按钮（由后端按意图动态下发，最多 2 个）：

    * 例 1（快递/日程）：`记一下` / `知道了`

    * 例 2（出发提醒）：`打开导航` / `推迟 15 分钟`

    * 例 3（账单提醒）：`去核对` / `已处理`

#### Type 5：定时简报与复盘摘要（`digest_briefing`）

> **场景**：早安日程简报（08:00）、晚间每日复盘（21:30）、每周开销总结。

* **视觉语义**：信息密度高但层次分明，大图标为「清晨/晚安态」MuseBall 或渲染好的极简数据缩略图。

* **Android 原生样式**：

  * 纯文本要点：`NotificationCompat.InboxStyle`（最多 5 行，每行 `• 精简短句`）。

  * 带图表总结（如周开销）：`NotificationCompat.BigPictureStyle`（后端或端侧渲染一张 `16:9` 极简纯白高对比度汇总图，展开即看全貌）。

* **UI 结构（`InboxStyle` 示例）**：

  * 标题：`早安 · 今日 3 项重点`

  * 折叠态：`10:00 产品评审 · 2 个待办 · 今日小雨记得带伞`

  * 展开态：

    ```
    • 10:00 产品评审（距出发还剩 1 小时，路况通畅）
    • 目标「本周跑 15km」已完成 10km，还差 1 次
    • 下午 16:00 预计有小雨，建议带伞
    • 昨日有 1 笔待确认的订阅扣费提醒
    
    ```

  * 底部按钮：`听语音播报`（后台直接 TTS 播报简报）/ `打开简报`

#### Type 6：已执行动作的撤销通知（`action_undo`）

> **场景**：Muse 在授权范围内自动完成了低风险操作（自动写入日程、整理灵感标签、自动静音骚扰通知）。

* **视觉语义**：翡翠绿（`#10B981`）强调色，低打扰静默（`IMPORTANCE_LOW`）。

* **Android 原生样式**：标准样式 + 强明确「撤销」按钮 + `setTimeoutAfter(30 * 60 * 1000)`（30 分钟后自动从通知栏淡出，但不影响 7 天内在 App 内撤销）。

* **UI 结构**：

  * 标题：`已自动帮你整理`

  * 正文：`已将「周五牙科复诊」加入日历（14:30）`

  * 底部按钮：**`撤销此操作`**（点击直接调用 Undo API 回滚，通知原地变为「已撤销」并在 2 秒后自动消失）

#### Type 7：后台守护常驻通知（`daemon_foreground`）

> **场景**：维持 Android Foreground Service 与 WebSocket 长连接，确保国内无 FCM 环境下实时触达与无障碍就绪。

* **视觉语义**：极简隐形，绝不抢戏（`IMPORTANCE_MIN`、`setSilent(true)`、`setShowWhen(false)`）。

* **UI 结构**：

  * 标题：`Muse 正在后台守护`

  * 正文：`实时连接正常 · 随时唤醒`（断网重连时短暂切换为 `网络重连中…`）

  * 底部按钮：`随时说一句`（直接拉起语音模态）

### 2.3 应用内前台悬浮通知（In-App Liquid Glass Banner）

当用户**正打开 Muse App**（比如停留在抽屉里的「目标页」或「灵感库」）时，拦截系统通知弹窗，改由顶栏下方滑出 **Apple 风格 Liquid Glass 悬浮胶囊**：

* **视觉规范**：

  * 容器：距顶部 `insets.top + 8px`，左右边距 `12px`，圆角 `20px`，背景采用 `BlurView`（`intensity={45}`，`experimentalBlurMethod="dimezisBlurView"`）+ 半透明白底 `rgba(255,255,255,0.86)`（暗黑模式 `rgba(24,26,32,0.88)`）+ `0.5px` 极细边框 + 柔和扩散阴影。

  * 左侧：`32×32` 迷你 `MuseBall` 或语义图标胶囊；中间：标题（14px SemiBold）+ 1 行副文案（12px Secondary）；右侧：审批类直接给微型 **`批准`** 蓝胶囊，普通消息给轻箭头。

* **动效规范**：`MotiView` 弹簧入场（`damping: 20, stiffness: 280`），支持**向上轻扫关闭**；非审批类 4 秒后自动回弹收起，审批类停留 8 秒或等用户操作。

### 2.4 通知数据协议（前后端统一 Payload）

WebSocket 推送与本地通知渲染共用同一份结构化定义：

```
export type MuseNotificationType =
  | 'approval_request'
  | 'live_task_progress'
  | 'chat_reply'
  | 'proactive_insight'
  | 'digest_briefing'
  | 'action_undo'
  | 'daemon_foreground';

export interface MuseNotificationPayload {
  id: string;                      // 用于原地更新或取消同一条通知
  type: MuseNotificationType;
  channelId: 'muse_approval' | 'muse_live_task' | 'muse_chat' | 'muse_proactive' | 'muse_daemon';
  title: string;
  body: string;
  subText?: string;                // 如 "主动提醒 · 地理围栏"
  emotion?: 'calm' | 'happy' | 'thinking' | 'asking' | 'alert';
  sensitive?: boolean;             // true 时锁屏自动脱敏
  deepLink: string;                // 如 "muse://approval/apr_123"
  // 按类型扩展字段
  approval?: {
    approvalId: string;
    appLabel: string;
    fields: Array<{ label: string; value: string }>;
    expiresAt: number;
  };
  progress?: {
    runId: string;
    currentStep: number;
    totalSteps: number;
    percent: number;               // 0..100
    indeterminate?: boolean;
    segments?: Array<{ length: number; colorHex: string }>;
  };
  digestLines?: string[];          // InboxStyle 最多 5 条
  undoToken?: string;              // 撤销令牌
  actions?: Array<{
    id: string;
    label: string;
    style: 'primary' | 'destructive' | 'neutral';
    backgroundSilent: boolean;     // true: 走 BroadcastReceiver 不打开 App
  }>;
}

```

### 2.5 通知工程实现拍板

* **不要只靠 `expo-notifications` 硬凑**：`expo-notifications` 无法调用 Android 16 `Notification.ProgressStyle`，也难以做到无感 `BroadcastReceiver` 原地更新与 `MessagingStyle + RemoteInput`。

* **推荐架构**：在现有 `modules/` 下新建轻量 Kotlin Expo Module **`modules/muse-notifications`**（纯 Kotlin + AndroidX Core，**零 C++/CMake**，完全不影响 Windows 构建速度）：

  1. `MuseNotificationManager.kt`：负责创建 5 个 Channel、按 `type` 路由到对应原生 Style 渲染（含 API 36 `ProgressStyle` 自动降级）。

  2. `MuseNotificationActionReceiver.kt`（`BroadcastReceiver`）：拦截「批准 / 拒绝 / 直接回复 / 撤销 / 停止任务 / 推迟」动作，通过 `WorkManager` 或直接发往常驻 Foreground Service 的 WebSocket，**无需拉起 RN 主界面即可完成业务闭环并原地刷新通知**。

## 3. 第二部分：Android 桌面卡片（Home Screen Widgets）设计与功能规范

### 3.1 技术选型拍板

| 维度 | 定案：`react-native-android-widget` | 备选：纯原生 Jetpack Glance | 
| ----- | ----- | ----- | 
| **开发效率** | **极高**：直接用类 RN JSX（`FlexWidget`, `TextWidget`, `SvgWidget`, `ImageWidget`）编写，复用 `tokens.ts` 色值与业务类型 | 需额外维护一套 Compose Glance DSL，改动样式成本高 | 
| **Windows / AGP 9 兼容性** | **极佳**：纯 Kotlin/Java 库，**无 C++ / CMake 编译**，不会触发 260 字符路径问题，完整支持 RN New Architecture 与 Expo Config Plugin | 兼容但配置与 Gradle 依赖较重 | 
| **调试体验** | 内置 `<WidgetPreview />` 组件，可在 App 开发页内 1:1 实时热重载预览所有卡片尺寸 | 每次改布局都要重打原生包 | 
| **数据共享** | 无头 `widgetTaskHandler` 直接读取 `expo-sqlite` / `MMKV` / `SharedPreferences` | 需手写原生 Bridge 同步数据 | 

> **工程定案**：采用 **`react-native-android-widget`**（搭配 Expo Config Plugin 在 `app.json` 声明全部 5 款 Widget），结合原生事件驱动 `requestWidgetUpdate()` 实现毫秒级状态同步。

### 3.2 桌面卡片统一视觉规范（Apple 级桌面质感）

1. **容器与圆角**：

   * 遵循 Android 12+ 系统动态圆角（`borderRadius: 24` \~ `28`），卡片内边距统一 `14dp`（小卡）或 `16dp`（中/大卡）。

   * **浅色卡片**：纯白 `#FFFFFF`（可选「毛玻璃半透模式」`rgba(255, 255, 255, 0.85)`，适配浅色/风景壁纸）+ `1px` 极淡内描边 `rgba(15, 23, 42, 0.06)`。

   * **深色卡片**：极夜黑 `#12141A`（可选半透 `rgba(18, 20, 26, 0.84)`）+ `1px` 极淡内描边 `rgba(255, 255, 255, 0.10)`。

2. **排版与留白克制**：

   * 标题 `14–15sp SemiBold`，正文 `12–13sp Regular`，辅助时间戳/标签 `11sp Medium`。

   * **反拥挤原则**：任何卡片至少保留 25% 呼吸留白，不堆叠多条分割线，优先用浅灰/浅蓝圆角胶囊区块（`#F4F6FA` / `#EBF3FF`）区分信息层级。

3. **按钮规范**：

   * 卡片内所有主按钮使用 **Muse 蓝胶囊 `#0064E0`**（白字），次按钮使用 **浅灰/浅蓝胶囊 `#F1F5F9` / `#EBF3FF`**，绝不使用重黑按钮。

### 3.3 5 款核心桌面卡片设计矩阵

| \# | 卡片名称 | 默认尺寸（Android 网格） | 可调尺寸 | 核心定位 | 是否支持桌面直接交互（不进 App） | 
| ----- | ----- | ----- | ----- | ----- | ----- | 
| **W1** | **Muse 伴侣球** | `2×2` | 固定 `2×2` | 桌面上的活体情绪入口 + 一键语音 | 否（点击直达语音/审批） | 
| **W2** | **快捷提问条** | `4×1` | `3×1` \~ `5×1` | 极简胶囊输入栏（文字/语音/识图） | 否（一键直达对应输入态） | 
| **W3** | **今日焦点与审批中心**（主力推荐） | `4×2` | `4×2` \~ `5×2` | 审批直批 + 实时任务进度 + 下一件事 | **是（桌面直接点「批准 / 拒绝」）** | 
| **W4** | **目标与灵感速记** | `4×2` | `4×2` \~ `4×3` | 活跃目标进度 + 待办直接勾选 + 记灵感 | **是（桌面直接勾选完成）** | 
| **W5** | **Muse 每日全景简报** | `4×4` | `4×3` \~ `5×4` | 第二屏个人 AI 仪表盘 | **是（勾选目标 + 刷新简报）** | 

#### W1：Muse 伴侣状态球（`2×2` 小卡）

> **定位**：让桌面“活起来”的情感化入口，一眼知道 Muse 现在的精神状态和有没有事找你。

* **布局结构**：

  * 居中偏上：高精度 **`MuseBall` 表情图**（`64×64dp`，按实时状态切换 6 套高清预设渲染图：平静微笑 / 专注工作 / 正在等你审批 / 早安元气 / 夜间轻眠 / 离线待连）。

  * 右上角角标：有待审批时显示琥珀金小圆点 + 数字（如 `1`）；无待办时显示极简浅蓝麦克风圆形微按钮（`28×28dp`）。

  * 底部状态文案（居中 1 行截断）：

    * 空闲：`一切就绪`

    * 跑任务：`正在比价机票…`

    * 待审批：`1 项等你点头`（琥珀金字）

* **交互热区**：

  * 点击球体主体 → 若有待审批直达 `muse://approval/latest`，否则打开主对话 `muse://chat`。

  * 点击右上角麦克风 → 直接拉起语音对话 `muse://voice`。

#### W2：快捷提问与多模态捕捉条（`4×1` 胶囊条）

> **定位**：替代传统搜索框，放在首屏 Dock 上方，0.5 秒触发 AI。

* **布局结构**（全圆角 `28dp` 极简胶囊，高度约 `56dp`）：

  * 左侧：`32×32dp` 圆形 `MuseBall` 头像。

  * 中间：占位提示语 `问 Muse，或记个灵感…`（浅灰 `#64748B`）。

  * 右侧：2 个独立圆形微按钮（`36×36dp`，浅蓝/浅灰底）：

    1. **相机/识图图标**（`muse://camera` — 拍账单、拍白板、拍菜单秒问）

    2. **声波语音图标**（Muse 浅蓝底 `#EBF3FF` + `#0064E0` 图标，直达 `muse://voice`）

* **交互热区**：点击左侧/中间区域直达主对话并自动聚焦拉起键盘（`muse://chat?focus=input`）。

#### W3：今日焦点与待审批中心（`4×2` 中卡 — 默认主力卡）

> **定位**：Muse 最核心的桌面中枢，**内容按优先级自动变形**（Smart Stack 思路），永远只展示当下最该看的一件事。

* **顶部状态条**（高度 `24dp`）：左侧迷你 `MuseBall` + `Muse` 标题；右侧状态胶囊（如 `需审批` / `执行中` / `今日日程`）。

* **主体区域（3 种动态形态，按优先级自动切换）**：

  1. **优先级 1 — 待审批态（有未处理 HITL 时）**：

     * 标题：`批准修改周六日程`

     * 摘要：`电影《沙丘 3》· 周六 19:30 · AMC 3 号厅`

     * 底部双按钮（**桌面原地执行，不打开 App**）：

       * `批准`（Muse 蓝胶囊 `#0064E0` 白字）→ 触发 `WIDGET_APPROVE`

       * `拒绝`（浅灰胶囊 `#F1F5F9` 灰字）→ 触发 `WIDGET_REJECT`

  2. **优先级 2 — 实时任务态（有后台 Agent 运行时）**：

     * 标题：`正在帮你筛选周六电影票`

     * 进度条（Muse 蓝圆角条）+ 底部小字 `amctheatres.com · 第 2/4 步`

     * 右下角小按钮：`查看`（直达 `muse://task/:runId`）

  3. **优先级 3 — 日常焦点态（平时默认）**：

     * 左侧主焦点：下一场日程或最新主动提醒（如 `14:30 产品周会 · 距开始 25 分钟`）。

     * 右侧/底部轻入口：一句话摘要 + 右下角快捷语音小圆钮。

#### W4：目标进度与灵感速记（`4×2` / `4×3` 可调尺寸卡）

> **定位**：面向 `Goals` 与 `Ideas` 空间，无需打开 App 就能推进目标和抓灵感。

* **顶部栏**：左侧 `今日目标`（附进度计数 `2/4`）；右侧两个轻胶囊按钮：**`+ 灵感`**（直达 `muse://ideas/new`）与 **`刷新`**。

* **主体列表**（`4×2` 显示 2–3 条，`4×3` 显示 4–5 条）：

  * 每行包含：**圆形复选框**（未选为 `1.5dp` 浅灰圆环，已选为 Muse 蓝实心圆 + 白勾）+ **目标/待办名称** + 右侧极简进度标签（如 `65%` 或 `18:00`）。

  * **原地打卡**：点击任意复选框立即触发 `WIDGET_TOGGLE_GOAL`，乐观更新勾选状态与计数，后台静默写入 `expo-sqlite` 并同步 `muse-bot`。

#### W5：Muse 每日全景简报（`4×4` 大卡）

> **定位**：放在桌面第二屏的“个人 AI 驾驶舱”。

* **自上而下 4 个轻模块（用柔和卡片间距分隔，无生硬线条）**：

  1. **头部问候与状态**：`MuseBall` + `下午好` + 一句动态洞察（如“今天节奏紧凑，16 点后有雨”）。

  2. **实时动态区**：优先展示待审批（可直批）或下一场日程卡片。

  3. **核心目标进度条**：2 条横向 Muse 蓝进度条（如“阅读《设计心理学》72%”）。

  4. **底部快捷动作栏**：3 等分浅蓝/浅灰圆角胶囊按钮 — `问 Muse` / `语音记事` / `拍图识别`。

### 3.4 桌面卡片刷新机制与配置页

#### 1. 三级刷新策略（既实时又省电）

* **L1 事件驱动实时刷新（0 延迟）**：

  * WebSocket 收到 `approval_request`、`live_task_progress`、`proactive_insight` 时，立即写入本地 `MMKV` 快照（key: `widget_snapshot_v1`），并调用 `requestWidgetUpdate({ widgetName: 'MuseFocusWidget' })` 定向刷新。

  * 用户在 App 内修改目标、审批或切换主题时，同样触发定向刷新。

* **L2 桌面交互乐观更新**：

  * 用户在 W3 点「批准」或 W4 点「勾选」时，`widgetTaskHandler` **先立即重绘 Widget 为已处理态**，再异步请求后端；若网络失败则回滚 UI 并弹出系统 Toast 提示。

* **L3 兜底定时刷新**：

  * `updatePeriodMillis: 1800000`（30 分钟），仅在设备亮屏解锁时刷新日程倒计时与早晚问候，绝不在夜间熄屏高频唤醒 CPU。

#### 2. 桌面卡片长按配置页（`reconfigurable`）

通过 `react-native-android-widget` 的 `registerWidgetConfigurationScreen` 提供极简设置页，支持每张卡片独立配置：

* **外观风格**：`跟随系统` / `纯白卡片` / `深黑卡片` / `半透明磨砂`（自动适配壁纸）

* **隐私保护开关**：开启后，W3 / W5 在桌面隐藏敏感日程标题与审批金额详情（显示为“1 项敏感操作待审批 · 点击查看”）。

## 4. 全量 Deep Link 路由协议表

所有通知点击与桌面卡片点击均通过 `expo-router` 统一路由解析（Scheme: `muse://`）：

| Deep Link URI | 目标页面 / 行为 | 来源 | 
| ----- | ----- | ----- | 
| `muse://chat` | 打开主对话并滚动至底部 | W1 / W3 / Type 3 | 
| `muse://chat?focus=input` | 打开主对话并自动聚焦输入框弹出键盘 | W2 / W5 | 
| `muse://chat/:threadId` | 打开指定侧边对话或简报线程 | Type 3 / Type 5 | 
| `muse://voice` | 直接拉起全屏语音对话模态并开始收音 | W1 / W2 / W5 / Type 7 | 
| `muse://camera` | 直接拉起相机/识图提问模态 | W2 / W5 | 
| `muse://approval/:approvalId` | 打开主对话并高亮定位到对应审批卡片 | W1 / W3 / Type 1 | 
| `muse://task/:runId` | 打开实时浏览器 / Agent 执行详情抽屉 | W3 / Type 2 | 
| `muse://ideas/new` | 打开灵感速记弹窗（支持文字/语音） | W4 | 
| `muse://goals` | 经抽屉导航直达目标空间 | W4 / W5 | 

## 5. 给 Coding Agent 的分阶段落地清单

### Phase 1：通知通道与原生模块骨架（`modules/muse-notifications`）

* \[ \] 创建纯 Kotlin Expo Module `modules/muse-notifications`，注册 5 个 `NotificationChannel`。

* \[ \] 添加纯白单色矢量小图标 `res/drawable/ic_stat_muse.xml` 与 6 张 `MuseBall` 静态高清大图标资源。

* \[ \] 在 `res/raw/` 预置可选内置提示音（`muse_approve.ogg` / `muse_chime.ogg`），并实现「内置音 / 系统音」版本化 Channel ID 切换与系统通道设置跳转。

* \[ \] 实现 7 种 `MuseNotificationType` 的原生构建器（含 Android 16 `Notification.ProgressStyle` 条件编译与低版本自动降级）。

* \[ \] 实现应用内前台 `LiquidGlassBanner.tsx`（`Moti` + `BlurView`），前台收到通知时自动拦截系统弹窗转前台胶囊。

### Phase 2：通知栏原地无感闭环

* \[ \] 实现 `MuseNotificationActionReceiver.kt`，处理 `APPROVE` / `REJECT` / `DIRECT_REPLY`（`RemoteInput`）/ `UNDO` / `CANCEL_TASK` / `SNOOZE`。

* \[ \] 接入 `muse-bot` 对应 API 与本地 SQLite 更新，验证**锁屏/下拉通知栏点击批准后不拉起 App 且通知原地变为已批准态**。

* \[ \] 接入锁屏隐私脱敏开关（`VISIBILITY_PRIVATE` + `setPublicVersion()`）。

### Phase 3：Android 桌面卡片（`react-native-android-widget`）

* \[ \] 安装 `react-native-android-widget`，在 `app.json` 配置 5 款 Widget 的尺寸、预览图与 `reconfigurable` 属性。

* \[ \] 建立统一的 `widgetStore.ts`（将 `MMKV` 快照结构化输出给无头 `widgetTaskHandler`）。

* \[ \] 依次实现 W2（`4×1` 快捷条）→ W3（`4×2` 焦点审批中枢）→ W1（`2×2` 伴侣球）→ W4（`4×2` 目标速记）→ W5（`4×4` 全景简报）。

* \[ \] 在 `/settings/widgets-preview` 放置开发期 `<WidgetPreview />` 预览页，逐一核对浅色/深色/半透 3 种样式与文字截断。

* \[ \] 联调 WebSocket 推送 → `requestWidgetUpdate()` 实时刷新与桌面原地「批准 / 勾选」回写。
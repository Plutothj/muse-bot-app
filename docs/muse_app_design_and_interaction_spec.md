# Muse 风格个人助理 Bot App — 产品设计、UI 交互与 Expo React Native 实现规范

> **文档用途**：本规范面向 AI Coding Agent（如 Cursor / Claude Code / Windsurf 等）及前端工程师，旨在使用 **Expo + React Native (TypeScript)** 1:1 复刻 **Meta Muse** 的核心交互范式、页面结构与视觉体验。  
> **执行原则**：Agent 应严格遵循本文档的路由架构、Design Tokens、组件状态机、动效参数与分阶段里程碑进行开发；在后端 API 未就绪时，优先使用结构化 Mock Data + 模拟流式推送实现完整的端到端交互闭环。

---

## 1. 产品心智与核心交互哲学（1:1 对标 Muse）

与传统“新建对话 -> 一问一答”的 Chatbot 不同，Muse 风格个人助理围绕**“一个长期在线、可并行做事、具备透明边界的专属伙伴”**设计，核心交互由以下 5 大支柱构成：

1. **单一持续主对话（Single Continuous Main Chat）+ 聊天气泡**
   - 像微信 / iMessage 那样与同一个人长期聊天，记忆跨会话持久化。
   - **非阻塞队列输入（Non-blocking Queue）**：Agent 正在后台思考或执行任务时，**绝不禁用输入框**；用户可随时连续发送多条消息或打断当前任务。
   - 使用**聊天气泡**而非平铺的 Markdown 长文档，以便清晰区分“用户的连发消息”、“并行任务的异步回报”与“Agent 的主动触达”。
2. **侧边对话（Side Chats）**
   - 复杂或独立主题（如“规划日本旅行”、“整理月度报销”）可开侧边对话隔离上下文，但底层共享全局记忆（`MEMORY.md`）。
3. **Chat 之外的结构化视图（Beyond Chat）**
   - 纯聊天无法承载长期追踪与结构化结果，因此配备 **Ideas（想法建议）**、**Goals（长期目标）**、**Feed（定时简报）**、**Library（交互式 Artifacts 资产库）** 四大辅助视图。
4. **全链路透明与人机协同审批（Transparency & Human-in-the-Loop）**
   - **顶部头像即状态监控入口**：顶部栏 Muse 头像下方实时显示当前后台动作；点击头像直接拉起「实时活动日志 + 权限面板」。
   - **结构化审批卡片（Approval Card）**：发邮件、支付、删改日程等不可逆操作，必须以带有明确「批准 / 拒绝」按钮与权限范围选择的卡片呈现，禁止仅用纯文本确认。
   - **实时浏览器/虚拟机预览（Live Browser Widget）**：Agent 浏览网页时，聊天流中嵌入实时小窗，支持一键「接管操作（Take Over）」。
5. **可定制的“个人专属感”与多模态语音**
   - 用户可为 Agent 命名、定制头像/标语、调节性格语气，并支持**三态实时语音交互**（仅语音 / 聊天气泡+悬浮形象 / 全屏面对面），支持随时语音打断（Barge-in）。

---

## 2. 技术栈与第三方库选型（Expo React Native）

推荐采用 **Expo Managed Workflow + Development Build (`expo-dev-client`)**，开启 React Native **New Architecture (Fabric + TurboModules)**，确保手势、键盘动画与长列表达到原生 60/120fps 水准。

### 2.1 核心依赖清单

| 分类 | 推荐库 | 选型理由与对应 Muse 交互 |
| :--- | :--- | :--- |
| **路由与框架** | `expo` (SDK 52/53+), `expo-router`, `typescript` | 文件系统路由，原生支持 Tabs、Drawer、Modal、Deep Linking |
| **UI 与样式系统** | `nativewind` (v4) + `tailwindcss` + `clsx` + `tailwind-merge` | **最适合 AI Coding Agent 执行**，零样板代码，精准支持 Light/Dark Mode 与 Design Tokens |
| **无头基础组件** | `react-native-reusables` (基于 `@rn-primitives/*`) | 提供可访问的 Switch、Dialog、Tabs、Select、Accordion 原语，配合 NativeWind 高度可定制 |
| **图标与视觉材质** | `lucide-react-native`, `expo-blur`, `expo-linear-gradient`, `expo-image` | 统一 1.75px 线性图标；毛玻璃吸顶栏/底栏；高性能头像与缩略图缓存 |
| **高性能列表** | `@shopify/flash-list` | 替代 FlatList，支撑数千条含富卡片/WebView 缩略图的持续长对话不掉帧 |
| **动画与手势** | `react-native-reanimated` (v3), `react-native-gesture-handler` | 弹簧物理动效、想法卡片左滑忽略、聊天气泡入场与语音球音频响应 |
| **键盘贴合交互** | `react-native-keyboard-controller` | **关键库**：实现 1:1 复刻 iMessage/Muse 的键盘跟手滑动收起（Interactive Dismiss）与底部输入框丝滑贴合 |
| **底部弹窗与抽屉** | `@gorhom/bottom-sheet` | 承载“活动日志/权限面板”、附件选择器、Artifact 快捷修改栏、权限范围选择器 |
| **富文本与 Artifacts** | `react-native-marked` (或 `react-native-markdown-display`), `react-native-webview` | 气泡内流式 Markdown 渲染；全屏/卡片内沙盒运行 HTML/React 交互式 Artifacts 与浏览器接管 |
| **语音与动效图形** | `@shopify/react-native-skia`, `expo-audio` (或 `expo-av`), `@livekit/react-native` (可选全双工语音) | Skia 绘制流体光晕语音球（Voice Orb）与环形进度条；支持后台语音与打断 |
| **触觉反馈与文件** | `expo-haptics`, `expo-image-picker`, `expo-document-picker`, `expo-sharing`, `expo-file-system` | 审批/发送/忽略触觉反馈；附件上传、`.zip` 记忆导入与 Artifact 导出分享 |
| **状态与本地存储** | `zustand`, `@tanstack/react-query`, `react-native-mmkv` | Zustand 管理对话流/队列/Agent 状态；MMKV 同步极速缓存主题、草稿与离线消息 |
| **实时通信** | `react-native-sse` (或原生 `WebSocket`) | 接收流式 Token、后台任务状态心跳、主动推送消息与实时审批请求 |

### 2.2 一键初始化命令（供 Agent 执行）

```bash
npx create-expo-app@latest muse-clone --template tabs
cd muse-clone

# 核心 UI、动画、手势与列表
npx expo install nativewind tailwindcss react-native-reanimated react-native-gesture-handler \
  react-native-safe-area-context react-native-screens react-native-svg \
  expo-blur expo-linear-gradient expo-image expo-haptics expo-file-system \
  expo-image-picker expo-document-picker expo-sharing expo-audio \
  @shopify/flash-list @gorhom/bottom-sheet react-native-keyboard-controller \
  react-native-webview @shopify/react-native-skia

# 状态管理、图标与 Markdown
npm install zustand @tanstack/react-query react-native-mmkv lucide-react-native \
  clsx tailwind-merge react-native-marked react-native-sse
```

---

## 3. 视觉设计系统（Design Tokens）

Muse 的视觉语言强调**“克制、温暖、高信噪比的日常通讯感”**——大面积留白 + 柔和中性灰底 + 极少但高辨识度的品牌渐变（仅用于 Muse 头像光环、语音模式与 AI 主动标识）。

### 3.1 色彩系统（Light / Dark 自适应）

```ts
// src/theme/tokens.ts
export const Colors = {
  light: {
    bgCanvas: '#FFFFFF',          // 主画布背景（聊天区）
    bgSubtle: '#F6F7F9',          // 二级背景（Ideas/Goals/Settings 卡片页底色）
    bgSurface: '#FFFFFF',         // 卡片表面
    bgSurfaceElevated: '#F1F3F6', // 悬浮输入框 / 胶囊按钮底色
    borderSubtle: '#EAECEF',      // 卡片与分割线 1px 描边
    borderStrong: '#D4D8DF',      // 审批卡片 / 聚焦输入框描边

    textPrimary: '#111318',       // 主文字
    textSecondary: '#5B6270',     // 副标题、状态说明、时间戳
    textTertiary: '#8E96A4',      // Placeholder、弱提示

    bubbleUserBg: '#111318',      // 用户气泡底色（深炭黑，或可选品牌蓝 #0064E0）
    bubbleUserText: '#FFFFFF',
    bubbleAgentBg: '#F3F4F6',     // Agent 气泡底色（柔和浅灰）
    bubbleAgentText: '#111318',

    accentPrimary: '#0064E0',     // 主交互强调色（Meta Blue 风格）
    accentSoft: '#EBF3FF',        // 强调色浅底（Tag / 选中胶囊）
    statusRunning: '#10B981',     // 后台运行中脉冲绿
    statusWarning: '#F59E0B',     // 等待审批琥珀黄
    statusDanger: '#EF4444',      // 拒绝 / 撤销 / 危险操作红
  },
  dark: {
    bgCanvas: '#0B0C0F',          // OLED 友好深炭黑（非纯黑，减轻视觉疲劳）
    bgSubtle: '#12141A',
    bgSurface: '#181B22',
    bgSurfaceElevated: '#222631',
    borderSubtle: '#262B36',
    borderStrong: '#3A4152',

    textPrimary: '#F3F5F8',
    textSecondary: '#9CA3AF',
    textTertiary: '#6B7280',

    bubbleUserBg: '#2563EB',
    bubbleUserText: '#FFFFFF',
    bubbleAgentBg: '#1C2029',
    bubbleAgentText: '#F3F5F8',

    accentPrimary: '#3B82F6',
    accentSoft: '#172554',
    statusRunning: '#34D399',
    statusWarning: '#FBBF24',
    statusDanger: '#F87171',
  },
  // Muse 专属虹彩渐变（仅用于 Avatar 外环、Voice Orb、PROACTIVE 徽章）
  museAuraGradient: ['#4F46E5', '#06B6D4', '#A855F7'] as const,
};
```

### 3.2 字体、圆角与间距规范

- **字体**：iOS 使用系统 `SF Pro`（`System`），Android 使用 `Roboto`；所有金额、倒计时、进度百分比强制启用 `fontVariant: ['tabular-nums']`。
- **字号层级**：
  - `PageTitle`: `28px / 34px`, `700` (Bold), letterSpacing `-0.5`
  - `HeaderTitle`: `16px / 20px`, `600` (SemiBold)
  - `HeaderStatus`: `12px / 16px`, `500` (Medium), `textSecondary`
  - `BodyChat`: `15.5px / 22px`, `400` (Regular)
  - `CardTitle`: `15px / 20px`, `600`
  - `Caption / Badge`: `12px / 16px`, `500`
- **圆角系统**：
  - 聊天气泡：`20px`（连续同发送者气泡的相邻角收敛为 `6px`，尾气泡靠外角为 `6px`）
  - 结构化卡片（审批/Artifact/Goal/Idea）：`20px`，内边距 `16px`
  - 输入框容器：`26px`（多行展开时保持 `22px`）
  - 胶囊按钮与标签：`9999px`
- **间距基准**：严格采用 `4px` 网格；页面水平安全边距 `16px`；卡片间距 `12px`；气泡组间距 `14px`，同组连发气泡间距 `4px`。

### 3.3 动效与触觉反馈规范（Motion & Haptics）

- **标准弹簧参数**：`{ damping: 22, stiffness: 260, mass: 0.9 }`（轻快无多余回弹）。
- **气泡入场**：`opacity: 0 -> 1`, `translateY: 10 -> 0`, `scale: 0.96 -> 1`（`200ms`）。
- **触觉映射（`expo-haptics`）**：
  - 发送消息 / 切换 Tab：`ImpactFeedbackStyle.Light`
  - 点击「批准执行」/ 确认操作：`NotificationFeedbackType.Success`
  - 点击「拒绝」/ 撤销权限：`ImpactFeedbackStyle.Medium`
  - 左滑忽略 Idea 卡片达到阈值：`ImpactFeedbackStyle.Rigid`

---

## 4. 信息架构与 Expo Router 目录树

```text
app/
├── _layout.tsx                    # Root Stack (GestureHandler + KeyboardProvider + Theme + BottomSheetModalProvider)
├── (onboarding)/                  # 首次引导流程（可跳过）
│   ├── welcome.tsx                # 欢迎页 + 核心价值动效
│   ├── persona.tsx                # 命名 + 头像定制 + 性格语气滑块
│   └── connectors.tsx             # 推荐连接的应用授权引导
├── (tabs)/                        # 主应用 5 Tab 结构
│   ├── _layout.tsx                # 自定义毛玻璃悬浮底栏（含未读红点与运行状态）
│   ├── chat.tsx                   # 【核心】主长对话 + 侧边对话抽屉
│   ├── ideas.tsx                  # 【想法】主动建议卡片流
│   ├── goals.tsx                  # 【目标】长期目标与行动计划追踪
│   ├── feed.tsx                   # 【动态】定时编辑简报
│   └── library.tsx                # 【资产库】Artifacts、文档、表格与文件
├── voice.tsx                      # Modal：实时语音与交互形象模式（3 种视图形态）
├── browser-takeover.tsx           # Modal：全屏实时云端浏览器接管页
├── artifact/[id].tsx              # Modal：交互式 Artifact 全屏查看与对话修改页
└── settings/                      # 设置与透明控制中心
    ├── index.tsx                  # 设置总览（身份、主动性、隐私、订阅）
    ├── connectors.tsx             # 应用互联（读写权限分离控制）
    ├── memory.tsx                 # 记忆文件查看/编辑/导入/重置
    └── proactivity.tsx            # 主动消息频率与免打扰时段
```

---

## 5. 页面级详细 UI 与交互规范

### 5.1 全局顶部栏（Chat 页核心特色：透明化状态锚点）

- **布局**：高度 `56px` + `SafeAreaTop`，背景采用 `BlurView (intensity: 80)` 吸顶悬浮，底部 `0.5px` 细描边。
- **左侧**：汉堡/侧边栏图标（`PanelLeft`），当有侧边对话在后台运行或等待审批时，右上角显示呼吸绿点或琥珀色数字角标。
- **中间（可点击热区）**：
  - 左侧 `34x34` 圆形 Muse 头像；**运行后台任务时，头像外圈呈现缓慢旋转的 `museAuraGradient` 细光环**。
  - 右侧两行文字：上行 `Muse 名称`（Bold `16px`），下行 `实时状态行`（`12px`），使用 `FadeInUp / FadeOutUp` 滚动切换，例如：
    - 空闲态：`在线 · 随时待命`
    - 运行态：`正在比价机票 · 后台 2 项任务`
    - 审批态：`等待你的批准 (1)`（文字变琥珀色）
  - **交互**：点击中间整个头像+文字区域 -> 触发 `Light` 触觉 -> 拉起 **「活动日志与权限面板」BottomSheet**（见 5.3）。
- **右侧**：
  - 语音模式图标（`AudioLines`）：点击进入 `/voice` 实时语音模式。
  - 设置入口图标（`SlidersHorizontal` 或用户小头像）：进入 `/settings`。

---

### 5.2 主对话页（`/(tabs)/chat.tsx`）与 7 类消息卡片

#### 列表行为规范
- 使用 `FlashList` 渲染（推荐 `inverted` 或 `maintainVisibleContentPosition`），支持**键盘交互式下拉收起（`keyboardDismissMode="interactive"`）**。
- 新消息到达时，若用户在底部 `120px` 以内则平滑滚动到底部；若用户正在上滑翻看历史记录，则在输入框上方悬浮一个胶囊按钮 `↓ 2 条新消息`，不强行打断阅读。

#### 7 种消息/卡片类型规范

1. **用户消息气泡（User Bubble）**
   - 右对齐，最大宽度 `78%`，背景 `bubbleUserBg`，文字 `bubbleUserText`。
   - 支持纯文本、图片网格（1-4 张自适应圆角拼接）、文件附件胶囊。
   - **排队状态**：当 Agent 正在执行前一任务、用户又连续发消息时，气泡右下角显示极小的 `已排队` / `已送达` 灰字，绝不阻塞发送。
   - 长按气泡：弹出上下文菜单（复制、引用回复、转为侧边对话、删除）。

2. **Agent 文本气泡（Agent Bubble）**
   - 左对齐，最大宽度 `84%`，背景 `bubbleAgentBg`，内部渲染 Markdown（支持加粗、列表、代码块、内联可点击链接）。
   - 流式输出时末尾显示柔和闪烁光标；生成完成后底部支持轻按出现隐式操作条（复制、点赞/点踩、朗读）。

3. **内联执行进度胶囊（Tool / Progress Pill）**
   - 紧贴 Agent 气泡上方，单行浅色胶囊（高度 `32px`）：左侧旋转 Spinner（或完成后的绿勾）+ 摘要文案（如 `已查阅 Gmail 与日历 · 3 步`）+ 右侧展开箭头。
   - **交互**：默认折叠保持聊天清爽；点击丝滑展开 Accordion，显示每一步工具调用的名称、耗时与简短摘要。

4. **实时浏览器 / 虚拟机卡片（Live Browser Widget）**
   - 宽度 `86%`，圆角 `20px`，带 `1px` `borderSubtle` 描边。
   - 顶部状态条：网站 Favicon + 域名（如 `amctheatres.com`）+ 绿点 `LIVE` 标签。
   - 中间画面：`16:10` 实时画面缩略图（轮询截图帧或 WebView 镜像）+ 底部半透明操作字幕（如 `正在选择周六晚 19:30 的中间座位...`）。
   - 底部操作栏：右侧主按钮 `接管操作 (Take Over)` -> 点击平滑弹出 `/browser-takeover` 全屏 Modal，用户可直接点按网页登录、过验证码或手动选座，关闭 Modal 后 Agent 自动续接。

5. **人机协同审批卡片（HITL Approval Card）— 核心差异化组件**
   - 视觉层级最高：`borderStrong`（等待态为琥珀色左竖条或高亮描边），清晰防止“横幅盲视”。
   - **结构**：
     - 顶栏：动作图标（如 Gmail / Stripe / Calendar）+ 标题（如 `批准发送邮件` / `批准一次性虚拟卡支付`）+ 风险标签（`外部操作` / `涉及金额`）。
     - 详情区：Key-Value 紧凑结构化列表（如收件人、主题、正文预览；或商户、金额 `$42.50`、卡号限额）。
     - **权限范围选择器（Scope Picker）**：轻量横向胶囊切换：`仅此一次 (默认)` | `本次任务` | `同类操作自动允许`。
     - 底部双按钮：左侧次按钮 `拒绝`（描边/浅灰），右侧主按钮 `批准执行`（高对比主色）。
   - **交互状态机**：
     - `pending` -> 点击「批准」-> 触发 `Success` Haptic -> 按钮变为加载态 -> 完成后卡片整体收缩为紧凑确认态（`✓ 已批准 · 已由一次性虚拟卡支付 $42.50`），防重复点击。
     - `rejected` -> 卡片变为置灰态（`✕ 已拒绝`），并自动在下方提示用户可补充修改意见。

6. **Artifact 交互预览卡片（Artifact Card）**
   - 当 Agent 生成网页仪表盘、行程单、Excel 报销表或 PDF 时，以富卡片呈现：左侧大图标/缩略图 + 标题（如 `2026 Q4 家庭开支追踪器`）+ 类型胶囊（`交互应用` / `XLSX` / `PDF`）+ `打开查看 →`。
   - 点击全屏打开 `/artifact/[id]`；同时自动归档到 `Library` Tab。

7. **主动触达分割线与提示（Proactive Check-in）**
   - 当 Agent 在后台因定时任务或邮件事件主动发消息时，气泡上方展示带微弱虹彩图标的小标：`✨ Muse 主动提醒 · 刚刚` + 来源胶囊（如 `来自目标：孩子开学准备`）。

#### 底部输入栏（Floating Composer）
- 使用 `KeyboardStickyView` 贴合键盘顶部。
- 布局：`[ + 附件按钮 ]` + `[ 自适应高度 TextInput (max 5 行) ]` + `[ 语音听写 Mic ]` + `[ 发送箭头按钮 ]`。
- **关键细节**：
  - 文本为空时，右侧显示 `声波图标`（一键进语音模式）；输入任意字符后平滑 Morph 变为 `向上发送箭头`。
  - 点击 `+` 拉起轻量 BottomSheet：拍照、相册、文件、快速关联应用、引用目标/Artifact。
  - **支持随时连发**：即使 Agent 正在流式回复，发送按钮依然可用，新消息进入待处理队列并立即上屏。

#### 侧边对话抽屉（Side Chats Drawer）
- 从屏幕左边缘右滑或点击顶部栏左上角按钮滑出（宽度 `82%` 屏幕宽，主界面右移并叠加 `40%` 遮罩）。
- 顶部固定置顶项：`主对话 (Main Chat)`（永不删除）。
- 中间列表：`侧边对话`（标题、最后消息预览、时间、状态指示灯：绿点=后台运行中、黄点=待审批）。
- 底部按钮：`+ 新建侧边对话`（点击后新建独立上下文线程，底部轻提示 `共享你的全局记忆`）。

---

### 5.3 活动日志与权限面板（Activity & Permissions BottomSheet）

- **触发**：点击主聊天页顶部栏的 Muse 头像/状态行。
- **形态**：`@gorhom/bottom-sheet`，默认吸附 `65%` 高度，支持上拉至 `92%`。
- **顶部 Segmented Control**：`活动记录 (Activity)` | `已授权限 (Permissions)`。
- **Tab 1 — 活动记录**：
  - 顶部“正在进行”区块：列出当前后台运行的任务卡片（名称、耗时、当前步骤、`暂停` / `终止` 按钮）。
  - 下方时间轴：按时间倒序记录 Agent 做过的所有动作（读邮件、浏览网页、触发定时检查、更新记忆），每条支持展开查看具体输入输出，确保**“看得见才敢信任”**。
- **Tab 2 — 已授权限**：
  - 按时间/范围分组展示当前生效的授权（如 `Gmail · 仅读取 · 持续有效`、`OpenTable · 预订餐厅 · 本次任务`）。
  - 每行右侧提供一键 `撤销` 按钮（点击需轻量确认或带 Undo Toast）。

---

### 5.4 实时语音与交互形象模式（`/voice.tsx`）

对标 Muse 2026 年 11 月发布的 **Realtime Voice & Expressive Avatar**：
- **三态布局切换（顶部胶囊或手势切换）**：
  1. `全屏形象 (Full Screen)`：居中大尺寸音频响应 Avatar / Skia 流体光球，随用户说话音量与 Agent 回复波形实时形变；下方 2 行半透明实时字幕。
  2. `伴随模式 (Alongside Chat)`：顶部 `35%` 显示迷你动态 Avatar，下方 `65%` 同步滚动聊天气泡与审批卡片（边说边看卡片操作）。
  3. `仅语音 (Voice Only)`：极简深色省电界面，仅保留呼吸声波与状态字（`正在聆听...` / `思考中...` / `说话中 · 随时可打断`）。
- **底部控制栏**：`静音 (MicOff)`、`切换音色/形象`、`切回文字`、红色圆形 `挂断 (PhoneOff)`。
- **后台通话支持**：切出 App 时在顶部保留系统麦克风占用指示，支持用户边看其他 App 边口头交代任务。

---

### 5.5 Ideas 标签页（`/(tabs)/ideas.tsx`）

解决“Agent 能力太强、用户不知道让它干什么”的冷启动难题：
- **顶部**：大标题 `想法 (Ideas)` + 横向分类过滤胶囊（`全部`、`每日 DAILY`、`效率`、`财务`、`健康`、`购物`）。
- **Idea Card 设计**：
  - 顶部徽章：若为高频日常追踪类（如热量记录、每日简报），高亮显示 `DAILY` 标签；右侧显示上下文来源（如 `基于你的日历`）。
  - 中间：简短有力的标题（如 `跟进上周取消航班的退款进度`）+ 2 行价值说明（说明 Muse 具体会怎么做、会交付什么）。
  - 底部操作：主按钮 `交给我来做 (Run)` -> 触发后自动跳转至 Chat（或新建 Side Chat）并立即开始执行；次按钮 `暂不需要`（或支持整卡左滑忽略 + 底部 4 秒 `撤销` Toast）。

---

### 5.6 Goals 标签页（`/(tabs)/goals.tsx`）

将一次性对话升级为长期追踪的项目板：
- **顶部**：大标题 `目标 (Goals)` + 右上角 `+ 新建目标` 按钮。
- **Goal Card 设计**：
  - 头部：目标标题 + 环形进度条（Skia 绘制，如 `60%`）+ 状态胶囊（`进行中` / `等待你确认` / `已完成`）。
  - 后台调度标签：展示 Agent 为该目标绑定的定时/事件触发器（如 `⏰ 每周日 10:00 自动检查食材清单`）。
  - 展开态：显示可勾选的行动计划 Checklist（用户勾选或 Agent 自动勾选均实时同步）+ 关联的 Artifacts 快捷入口 + 底部 `在对话中讨论` 按钮。

---

### 5.7 Feed 标签页（`/(tabs)/feed.tsx`）

- 杂志/编辑部风格的定时简报流（如「早安简报 · 08:00」、「本周订阅与账单审计」、「关注的机票降价汇总」）。
- 每张卡片包含：期数/时间戳、大标题、3-4 条结构化要点（带数据高亮）、来源引用小标。
- 卡片底部操作：`追问 Muse`（带上下文跳转 Chat）、`收藏到资产库`、`调整推送频率`。

---

### 5.8 Library 资产库（`/(tabs)/library.tsx`）与 Artifact 查看器（`/artifact/[id].tsx`）

- **Library 列表页**：
  - 顶部搜索框 + 类型过滤胶囊（`全部`、`交互应用`、`表格`、`文档/PDF`、`图片/媒体`）+ 视图切换（双列网格 / 列表）。
  - 卡片展示缩略图/类型图标、名称、更新时间与所属对话/目标标签。
- **Artifact 全屏查看器（`/artifact/[id].tsx`）**：
  - 顶栏：返回、标题、分享/导出按钮（调用 `expo-sharing`）、在原对话中定位。
  - 主内容区：
    - 交互式 HTML/React 应用：通过沙盒 `WebView` 渲染（禁用非必要外部跳转，注入安全 Bridge 以便读写该 Artifact 的本地状态）。
    - 表格/文档：原生表格预览或 PDF/Markdown 渲染。
  - **底部悬浮快捷修改条**：内置单行输入框 `告诉 Muse 要怎么修改...`（如“在底部加一行总计”），提交后原地流式更新 Artifact 版本，支持查看历史版本并回退。

---

### 5.9 设置、应用互联与透明记忆中心（`/settings/*`）

1. **Muse 身份定制**：修改头像（支持内置风格化形象库 + 自定义图片/Emoji）、名称、标语、对话风格滑块（简洁 ↔ 详尽、正式 ↔ 幽默）、音色选择。
2. **应用互联（Connectors）**：
   - 分组展示（沟通与日程：Gmail / Calendar / Slack；财务与购物：Stripe / 银行只读；健康：Apple Health；效率：Notion / Drive）。
   - **读写分离开关**：每个已连接应用点开后，独立展示 `允许读取 (Read)` 与 `允许写入/发送 (Write)` 两个开关，以及敏感内容过滤提示（如“自动过滤邮箱中的一次性验证码与重置密码链接”）。
3. **记忆透明中心（Memory）**：
   - 以分类卡片形式展示 Muse 记住的关于你的事实（偏好、人际关系、日程习惯、当前项目），每条支持一键删除或编辑。
   - 提供 `高级模式：查看原始 Markdown`（切换查看/编辑 `MEMORY.md`、`USER.md`、`SOUL.md`）。
   - 底部提供 `导入其他 AI 记忆 (.zip)` 与 `重置全部记忆`（二次确认）。
4. **主动性控制（Proactivity）**：
   - 4 档单选：`关闭主动消息` | `仅紧急与待审批` | `平衡（默认）` | `积极建议`。
   - 免打扰时段（Quiet Hours）时间选择器。

---

## 6. 核心 TypeScript 数据模型（供 Agent 直接建表/写 Store）

```ts
// src/types/muse.ts

export type AgentRunState = 'idle' | 'thinking' | 'working' | 'waiting_approval';

export interface AgentStatus {
  state: AgentRunState;
  statusText: string;            // 顶部头像下方实时文案
  activeTaskCount: number;
  pendingApprovalCount: number;
}

export type MessageKind =
  | 'text'
  | 'tool_progress'
  | 'browser_live'
  | 'approval_request'
  | 'artifact_card'
  | 'proactive_notice';

export interface ApprovalPayload {
  approvalId: string;
  actionType: 'send_email' | 'purchase' | 'calendar_write' | 'external_post' | 'other';
  serviceName: string;           // e.g., "Gmail", "Stripe Virtual Card"
  title: string;
  riskLevel: 'medium' | 'high';
  details: Array<{ label: string; value: string }>;
  allowedScopes: Array<'once' | 'task' | 'always'>;
  selectedScope: 'once' | 'task' | 'always';
  status: 'pending' | 'approved' | 'rejected' | 'expired';
}

export interface BrowserLivePayload {
  sessionId: string;
  url: string;
  domain: string;
  stepCaption: string;
  previewImageUrl?: string;
  isLive: boolean;
}

export interface ArtifactRef {
  id: string;
  title: string;
  type: 'interactive_web' | 'spreadsheet' | 'document' | 'pdf' | 'media';
  summary: string;
  updatedAt: string;
  htmlContent?: string;          // 用于 WebView 沙盒渲染
  fileUrl?: string;
  goalId?: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;              // 'main' 或 sideChatId
  role: 'user' | 'agent' | 'system';
  kind: MessageKind;
  content?: string;
  createdAt: string;
  isStreaming?: boolean;
  isProactive?: boolean;
  proactiveSource?: string;      // e.g., "目标：半程马拉松训练"
  deliveryState?: 'queued' | 'sent' | 'failed';
  toolSteps?: Array<{ id: string; label: string; status: 'running' | 'done' | 'error' }>;
  approval?: ApprovalPayload;
  browserLive?: BrowserLivePayload;
  artifact?: ArtifactRef;
}

export interface IdeaCard {
  id: string;
  title: string;
  description: string;
  category: 'daily' | 'productivity' | 'finance' | 'health' | 'shopping';
  isDaily?: boolean;
  contextHint: string;           // e.g., "基于你最近的邮箱订阅记录"
  promptToRun: string;
}

export interface GoalItem {
  id: string;
  title: string;
  progress: number;              // 0 - 100
  status: 'active' | 'needs_input' | 'completed';
  scheduleLabel?: string;        // e.g., "每周五 18:00 检查进度"
  steps: Array<{ id: string; text: string; done: boolean }>;
  linkedArtifactIds: string[];
  linkedThreadId?: string;
}

export interface FeedEdition {
  id: string;
  title: string;
  editionLabel: string;          // e.g., "早安简报 · 今天 08:00"
  summaryBullets: string[];
  isRead: boolean;
  createdAt: string;
}
```

---

## 7. 给 Coding Agent 的分阶段执行指令（Execution Roadmap）

请按以下 **5 个里程碑** 顺序构建，每完成一个阶段先确保 TypeScript 编译通过、iOS/Android Simulator 无报错，再进入下一阶段：

### Phase 1：基础工程、Design Tokens 与导航骨架
- 初始化 Expo Router + NativeWind v4 + Reanimated + GestureHandler + `KeyboardProvider` + `BottomSheetModalProvider`。
- 实现 `src/theme/tokens.ts` 与完整的 Light/Dark 自适应配置。
- 搭建 5 个主 Tab（`chat`, `ideas`, `goals`, `feed`, `library`）+ 自定义毛玻璃底部 TabBar（含角标支持）+ 全局顶部状态 Header。
- 建立 `src/store/useMuseStore.ts`（Zustand + MMKV 持久化），内置丰富的真实感 Mock 数据（含 1 条运行中的后台任务、1 张待审批卡片、1 张实时浏览器卡片、1 个交互式 HTML Artifact、5 张 Ideas、3 个 Goals、2 篇 Feed）。

### Phase 2：核心主对话流、7 类卡片与侧边对话抽屉
- 使用 `FlashList` + `KeyboardStickyView` 实现主对话页，确保**非阻塞连发消息队列**与丝滑键盘跟手收起。
- 完整实现 7 种消息卡片组件，重点打磨 **HITL Approval Card（含 Scope 切换与状态锁定）**、**Tool Progress 折叠胶囊** 与 **Live Browser 预览卡**。
- 实现流式回复模拟器（Mock SSE）：用户发消息后，顶部头像外环开始渐变旋转、状态文字动态更新、气泡逐字输出。
- 实现左滑侧边对话抽屉（Main Chat 置顶 + Side Chats 切换与新建）。

### Phase 3：透明化控制台与沉浸式 Modal
- 实现点击顶部头像拉起的 **Activity & Permissions BottomSheet**（实时活动时间轴 + 一键暂停/终止 + 权限一键撤销）。
- 实现 `/browser-takeover.tsx` 全屏 WebView 接管弹窗（含顶部“你正在接管浏览器”提示条与“交还给 Muse”按钮）。
- 实现 `/artifact/[id].tsx` 全屏交互式 Artifact 查看器（内置一个真实可交互的 HTML/JS 开支追踪器 Mock，支持底部输入框触发局部修改）。

### Phase 4：Ideas、Goals、Feed 与 Library 联动闭环
- 完成 `Ideas` 页：分类筛选、左滑忽略（带 Undo Toast）、点击「交给我来做」自动切回 Chat 并注入任务执行。
- 完成 `Goals` 页：Skia 环形进度条、可交互 Checklist、点击「在对话中讨论」携带目标上下文跳转。
- 完成 `Feed` 页与 `Library` 页（搜索、筛选、网格/列表切换、点击打开 Artifact Viewer）。

### Phase 5：Onboarding、实时语音三态与设置/记忆中心
- 实现 3 步式 Onboarding（欢迎 -> 命名/头像/语气定制 -> 推荐连接器）。
- 实现 `/voice.tsx`：Skia 音频响应光球、三态切换（全屏 / 伴随聊天 / 仅语音）、模拟实时字幕与打断交互。
- 实现 `/settings/*`：身份编辑、读写分离 Connectors 开关、可视化+Markdown 双模式 Memory 编辑器、主动性频率与免打扰设置。

---

## 8. 关键实现避坑指南（Agent 必读）

1. **键盘与 FlashList 兼容性**：在 iOS 与 Android 上统一使用 `react-native-keyboard-controller` 的 `KeyboardAvoidingView` / `KeyboardStickyView`，不要混用 React Native 自带的 `KeyboardAvoidingView`，否则在 Android 上会出现底栏跳动或留白。
2. **聊天气泡圆角合并逻辑**：渲染每条消息时，计算 `isFirstInGroup` 和 `isLastInGroup`（同一 `role` 且时间间隔 `< 2 分钟`），动态调整对应角圆角（`20px` vs `6px`），这是还原原生 IM 质感的关键细节。
3. **Approval Card 防误触**：审批卡片在提交瞬间立即乐观锁定按钮为 `submitting` 状态，防止用户双击导致重复发邮件或重复扣款。
4. **WebView 沙盒安全**：Artifact 查看器的 `WebView` 必须禁用未知协议跳转（`onShouldStartLoadWithRequest` 仅放行白名单），避免生成的 HTML 意外跳出 App。
5. **Reanimated 性能**：顶部头像旋转光环与语音球波形动效必须全程跑在 UI Thread（`useSharedValue` + `useAnimatedStyle` / Skia `useDerivedValue`），严禁使用 `setInterval` 驱动 `setState`。

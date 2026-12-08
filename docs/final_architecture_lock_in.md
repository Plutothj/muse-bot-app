# Muse / Jarvis 个人助理 App（Android 版）— 终极架构定案与生产级工程总纲

> **最高优先级裁决文档**：若与早期讨论文档存在选型分歧（例如列表库、网络客户端、气泡颜色或推送方案），**一律以本文档定案为准**。Coding Agent 在动手编码前必须先通读本文档。

---

## 1. 终极技术栈拍板表（不再多选）

| 架构层 | 最终定案 | 明确弃用 / 理由 |
| :--- | :--- | :--- |
| **目标平台** | **Android Only**（Expo SDK 52/53+ + `expo-dev-client` + New Architecture） | 彻底释放 Android 无障碍与通知栏感知能力 |
| **聊天滑动列表** | **`@legendapp/list`**（正向渲染 + `alignItemsAtEnd` + `maintainScrollAtEnd`） | 取代 `FlatList` / `FlashList` 倒置黑魔法，天生适配 AI 流式增高与吸底 |
| **AI 流式与状态** | **Vercel AI SDK (`ai` + `@ai-sdk/react` `useChat`)** + 50ms 批处理防闪烁 Markdown | 行业标准流式协议，入口补 3 行 Web Polyfill 即可在 RN 稳定运行 |
| **声明式生成 UI** | **Google A2UI v1.0 原生渲染器** + 沙盒 `WebView` Artifact（互补） | 表单/选项/审批卡走 A2UI 120fps 原生渲染；复杂大屏走 Artifact |
| **普通网络与缓存** | **`@tanstack/react-query` + `expo/fetch`** | **弃用 `axios`**；`expo/fetch` 原生支持 `ReadableStream` 且与 AI SDK 同源 |
| **实时双向通道** | **原生 `WebSocket`**（心跳重连 + `deviceId` 绑定） | 承载主动推送、灵动岛/通知进度与反向 `DeviceToolCall`（含无障碍动作） |
| **三层本地存储** | • **`expo-sqlite`**：完整历史聊天 + 游标分页 + 本地全文搜索（冷启动秒开）<br>• **`react-native-mmkv`**：草稿、主题、设置、`LiveContextSnapshot`<br>• **`expo-secure-store`**：JWT / Refresh Token（Android Keystore 硬件加密） | 解决数千条长对话内存爆炸与敏感凭证安全问题 |
| **UI 与丝滑动效** | **`nativewind` (v4) + `moti` + `react-native-reanimated` (v3) + `react-native-keyboard-controller` + `lottie-react-native` + `burnt` + `lucide-react-native`** | 彻底消除 RN 僵硬感；禁用 RN 原生 `KeyboardAvoidingView` |
| **Android 原生能力** | **Expo Modules API (Kotlin)**：`AccessibilityService` + `TYPE_ACCESSIBILITY_OVERLAY` 急停条 + `NativeSafetyGuard` + `NotificationListenerService` | 保留 Expo 工作流，同时获得跨 App 自动化与零 OAuth 通知感知 |
| **后台推送与保活** | **Android Foreground Service 常驻 + WebSocket 长连接 + 本地 `expo-notifications`** | 绕开国内无梯子收不到 Google FCM 推送的死穴，零厂商 SDK 折腾 |
| **热更新与排障** | **`expo-updates` (EAS OTA)** + 设置页「端侧诊断日志一键导出 JSON」 | 改 UI/动效/A2UI 秒级热更，仅改 Kotlin 原生代码时才重打 APK |

### 一键补齐新增依赖命令
```bash
npx expo install @legendapp/list expo-sqlite expo-secure-store expo-updates \
  expo-speech-recognition expo-notifications
npm install ai @ai-sdk/react @tanstack/react-query moti burnt \
  web-streams-polyfill text-encoding-polyfill @ungap/structured-clone
```

---

## 2. 对话视觉定案（彻底告别“瀑布流”，回归真实对话感）

1. **头像轨道与左右宽度错落（拍板：单侧 Muse 头像）**：
   - **左侧（Muse）**：固定 **`28×28px` 圆形 Muse 头像 + `8px` 间距 + 内容区（`maxWidth: 80%~82%`）**。同一轮连续发出的“文字 + 进度胶囊 + 审批卡 + A2UI 卡片”共用左侧缩进，**仅在首条显示 1 个头像**，后续条目用 `28px` 透明占位左对齐。
   - **右侧（用户）**：靠右对齐，不显示用户头像以释放手机宽度，气泡 **`maxWidth: 72%`**，背景采用清透 **Muse 蓝渐变（`#007AFF → #2563EB`）** + 柔和蓝影。
2. **卡片降噪与去黑化**：
   - 审批卡、实时浏览器、Artifact 卡片全部收进左侧 `82%` 对话轨道，禁止通栏铺满。
   - **主动提醒去框化**：快递派送、降雨预警等主动通知，渲染为挂在 Muse 头像下的普通浅灰气泡（顶部仅加一行极轻小字 `✨ 主动提醒 · 地理围栏`），不再套一层大白框。
   - **全局零重黑按钮**：所有主按钮统一 Muse 蓝（`#0064E0` / Dark `#3B82F6`），次级选中胶囊统一浅蓝底（`#EBF3FF` / `#0064E0`）。
3. **呼吸感与 Web 预览规范**：
   - 间隔超过 5 分钟的新消息组之间，居中插入淡灰色时间戳（如 `14:20`）。
   - 所有列表加 `showsVerticalScrollIndicator={false}`，并在 `global.css` 隐藏 Web 默认滚动条：
     ```css
     ::-webkit-scrollbar { display: none; width: 0; height: 0; }
     * { scrollbar-width: none; -ms-overflow-style: none; }
     ```
   - 底部 TabBar 在键盘弹出、输入框聚焦、附件/`/`菜单展开或进入侧边对话时，通过 `moti` `translateY: 110` 丝滑下潜隐藏，杜绝与输入框重叠。

---

## 3. 生产级工程补丁（6 大防坑定案）

### 3.1 本地 SQLite 秒开与分页（`expo-sqlite`）
```sql
-- 核心表结构（App 启动 0ms 读取最近 30 条渲染，上滑按 created_at 游标分页）
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  is_main INTEGER DEFAULT 0,
  status TEXT DEFAULT 'idle',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL,           -- 'user' | 'agent' | 'system'
  kind TEXT NOT NULL,           -- 'text' | 'approval_request' | 'a2ui_surface' | ...
  payload_json TEXT NOT NULL,   -- 完整结构化消息体
  seq INTEGER DEFAULT 0,        -- 用于流式断线续传
  status TEXT DEFAULT 'done',   -- 'queued' | 'streaming' | 'done' | 'failed'
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_thread_time ON messages(thread_id, created_at DESC);
```

### 3.2 流式断线续传协议（进电梯 / 切后台不丢字）
- 云端每生成一段内容即递增 `seq` 并落库。
- 当客户端检测到 SSE 中断、断网恢复或从后台切回前台（`AppState === 'active'`），自动检查本地是否有 `status === 'streaming'` 的消息：
  - 调用 `GET /v1/messages/{messageId}/resume?afterSeq={lastSeq}`，无缝续接剩余流或直接拉取完整终态并更新 SQLite。
- 用户离线时发送的消息落库为 `status: 'queued'`，网络恢复后按序自动补发并去重（携带客户端生成的 `clientMessageId`）。

### 3.3 Android 后台保活与推送闭环
- 启动 `IMPORTANCE_LOW` 前台常驻通知（“Muse 正在后台守护”），维持一条轻量 WebSocket 心跳（`30s` ping/pong，断线指数退避重连）。
- 收到云端主动消息或 HITL 审批事件时，由端侧直接触发 `expo-notifications` 本地高优通知（支持锁屏直接点「批准 / 拒绝」Action），彻底摆脱对 Google FCM 的依赖。

### 3.4 安全认证与多设备互斥锁
- 登录凭证（`accessToken` / `refreshToken`）**严禁存入普通 MMKV**，统一使用 `expo-secure-store`（Android Keystore 硬件加密）。
- 每次建立 WebSocket 时上报持久化 `deviceId`；云端下发 **Android 无障碍操控指令** 时，仅路由到当前绑定为 `primaryDeviceId` 的活跃手机，防止多端冲突误操作。

### 3.5 云端模型三层路由（控制 80% Token 成本）

| 任务层级 | 路由模型档位 | 适用场景 |
| :--- | :--- | :--- |
| **L1 极速低成本模型** | Flash / Mini / Haiku 级 | 通知栏账单/取件码结构化提取、主动防打扰门控（Silence Gate）、纯文本精简 UI 树常规点击 |
| **L2 旗舰推理模型** | Frontier 主力模型 | 主对话复杂推理、长期目标规划、多工具编排、生成 A2UI JSON 与 HTML Artifact |
| **L3 多模态视觉兜底** | Vision 旗舰模型 | 仅当 Android 压缩 UI 树节点 `< 5`（小程序/图片按钮）或截屏分享识别时按需触发 |

### 3.6 OTA 热更新与端侧诊断日志
- 集成 `expo-updates`，JS/TS 层（UI、动效、A2UI 组件库、输入框交互）通过 EAS Update 秒级下发，无需重装 APK。
- 在内存 + SQLite 保留最近 `500` 条环形结构化日志（记录围栏触发、无障碍拦截原因、WebSocket 重连、A2UI 渲染错误），并在 `/settings/diagnostics` 提供一键导出 JSON 分享，方便快速排障。

---

## 4. 项目 `docs/` 文档总索引（给 Coding Agent 的阅读顺序）

将以下文件放进仓库，Coding Agent 按顺序加载即可零歧义端到端交付：
1. `AGENTS.md`（放根目录）— 仓库铁律、红线与 Phase 自检清单
2. `docs/FINAL_ARCHITECTURE_LOCK_IN.md`（本文档）— **最高优先级技术栈与架构终极定案**
3. `docs/MUSE_APP_DESIGN_AND_INTERACTION_SPEC.md` — 5 大 Tab 信息架构、7 类消息卡片与核心业务流
4. `docs/ONBOARDING_AND_SETUP_UI_SPEC.md` — 首屏欢迎与 4 步初始化反模板审美规范
5. `docs/MUSE_UI_MOTION_AND_ICON_SPEC.md` — 全量按钮双主题色值、Lucide Icon 选型与 Moti 弹簧参数
6. `docs/CHAT_STREAMING_COMPOSER_AND_A2UI_SPEC.md` — 防闪烁流式渲染、多功能输入栏与 A2UI v1.0 原生渲染器
7. `docs/JARVIS_DEVICE_CLOUD_CONTEXT_SPEC.md` — 端云全维感知矩阵与 13 项主动生活场景
8. `docs/ANDROID_ACCESSIBILITY_AGENT_SPEC.md` — Kotlin 无障碍引擎、原生硬安全护栏与通知栏感知
9. `docs/CLOUD_AGENT_SYSTEM_PROMPT.md` — 云端 Agent 提示词模板、上下文注入与防打扰门控协议

# AGENTS.md — Muse/Jarvis Personal Agent App (Expo React Native)

> 本文件供 AI Coding Agent（Cursor / Claude Code / Codex / Windsurf 等）在执行本仓库任务时严格遵循。所有产品与架构细节以 `docs/MUSE_APP_DESIGN_AND_INTERACTION_SPEC.md` 与 `docs/JARVIS_DEVICE_CLOUD_CONTEXT_SPEC.md` 为唯一事实来源（Source of Truth）。

---

## 1. 项目定位与技术栈红线

- **框架**：Expo Managed Workflow + Development Build（`expo-dev-client`），启用 React Native New Architecture，TypeScript `strict: true`。
- **路由**：`expo-router` 文件系统路由，严禁手写传统 React Navigation `createStackNavigator` 混用。
- **样式**：`nativewind` (v4) + `tailwindcss` + `src/theme/tokens.ts`，所有组件必须同时兼容 **Light / Dark Mode**，禁止硬编码纯白/纯黑十六进制色值（必须走语义 Token）。
- **列表与键盘（强制）**：
  - 聊天与动态列表一律使用 `@shopify/flash-list`，禁止使用 `FlatList` 渲染主对话流。
  - 键盘贴合与避让一律使用 `react-native-keyboard-controller`（`KeyboardProvider` + `KeyboardStickyView`），**禁止混用 React Native 自带的 `KeyboardAvoidingView`**。
- **弹窗与手势**：BottomSheet 一律使用 `@gorhom/bottom-sheet`；动效一律使用 `react-native-reanimated` (v3) 与 `@shopify/react-native-skia`，所有持续动画（如头像光环旋转、语音球波形）必须跑在 **UI Thread**，严禁用 `setInterval` 驱动 `setState`。
- **状态与缓存**：`zustand` 管理客户端状态，`react-native-mmkv` 做同步持久化，`@tanstack/react-query` 管理服务端同步数据。

---

## 2. 不可违背的产品交互硬约束

1. **非阻塞主对话输入框**：Agent 正在流式输出或后台执行任务时，**绝不禁用输入框或发送按钮**；用户连续发送的消息必须立即上屏并进入待处理队列（`deliveryState: 'queued'`）。
2. **聊天气泡分组圆角**：同一 `role` 且间隔 `< 2min` 的连续气泡，必须动态收敛相邻角圆角（外角 `20px`，相邻内角 `6px`）。
3. **顶部头像即透明监控入口**：主聊天页顶部栏中间的 Muse 头像 + 实时状态行必须可点击，点击后拉起 **Activity & Permissions BottomSheet**。
4. **结构化 HITL 审批卡**：发送邮件、支付、删改日程等外部不可逆操作，必须渲染 `ApprovalCard`（含权限范围选择 `once | task | always` + 明确「拒绝 / 批准」按钮）；用户点击后必须立即乐观锁定按钮防止双击重复提交。
5. **端侧感知省电与隐私红线**：
   - **禁止**在后台持续轮询原始 `Accelerometer` 或高精度 GPS；位置使用 `Geofencing` + `SignificantLocationChange`，运动/睡眠使用系统协处理器（HealthKit / Health Connect）。
   - **冷启动零权限弹窗**：首次打开 App 禁止直接弹系统权限窗；必须在用户主动开启对应开关并阅读说明卡片（Pre-Permission Primer）后再申请。
   - **禁止后台静默上传剪贴板或全量相册**：剪贴板仅在前台做本地正则匹配并展示可选胶囊，由用户点击确认后才上报。

---

## 3. 目录结构约定

```text
app/                        # Expo Router 页面（仅做布局与路由装配，不写重业务逻辑）
src/
├── components/
│   ├── chat/               # 7 类消息气泡、ApprovalCard、LiveBrowserCard、Composer
│   ├── sheets/             # ActivityPermissionsSheet、AttachmentSheet、ScopePicker
│   ├── voice/              # Skia VoiceOrb、三态语音视图
│   └── ui/                 # 基础 Design System 原语（Button, Badge, Card, Switch）
├── services/
│   ├── context/            # ContextEngine、边缘防抖过滤器、离线事件队列
│   ├── realtime/           # SSE/WebSocket 客户端、Mock 流式模拟器、DeviceToolDispatcher
│   └── mock/               # 结构化 Mock 数据（确保无后端时全流程可交互）
├── store/                  # useMuseStore.ts、useContextStore.ts、useSettingsStore.ts
├── theme/                  # tokens.ts（Light/Dark 色彩、圆角、字号、弹簧参数）
└── types/                  # muse.ts、context.ts（严格复用规范中的 Interface）
```

---

## 4. 分阶段执行协议（严格按序推进）

每次只推进**一个 Phase**，完成自检后再汇报并等待进入下一阶段：

1. **Phase 1 — 骨架与设计系统**：初始化依赖、配置 NativeWind + `tokens.ts`、搭建 5 个主 Tab（`chat`, `ideas`, `goals`, `feed`, `library`）+ 毛玻璃 TabBar + 全局状态 Header + Zustand/MMKV Mock Store。
2. **Phase 2 — 核心对话与侧边抽屉**：实现 `FlashList` + `KeyboardStickyView` 主对话流、7 类消息卡片（重点打磨 `ApprovalCard` 状态机）、非阻塞发送队列、Mock SSE 流式回复、左滑 Side Chats 抽屉。
3. **Phase 3 — 透明控制台与沉浸式 Modal**：实现顶部头像拉起的 Activity & Permissions BottomSheet、`/browser-takeover` 全屏接管页、`/artifact/[id]` 沙盒 WebView（内置可交互 HTML 开支追踪器 Mock + 底部快捷修改栏）。
4. **Phase 4 — 四大辅助视图闭环**：完成 `Ideas`（分类 + 左滑忽略 Undo + 一键运行跳 Chat）、`Goals`（Skia 环形进度 + Checklist + 讨论跳转）、`Feed`、`Library` 全链路联动。
5. **Phase 5 — Onboarding、三态语音与 Jarvis 感知模拟器**：完成 3 步 Onboarding、`/voice` 三态语音界面、`/settings/*`（身份/读写分离 Connectors/Markdown 记忆编辑/主动性控制），并内置 **Jarvis 传感器调试面板（Dev Simulator）** 与 `ContextEngine`（先 Mock 模拟离家/到家/跑步/低电量/截屏分享/NFC，再按需接入真机原生插件）。

---

## 5. 完成前必跑自检清单（Verification Gate）

每个 Phase 结束前，Agent 必须执行并确认以下检查全部通过：
- [ ] `npx tsc --noEmit` 零类型错误。
- [ ] Light Mode 与 Dark Mode 均无文字不可见或硬编码背景色问题。
- [ ] 无 `FlatList` 替代 `FlashList`、无 RN 原生 `KeyboardAvoidingView` 混用、无 `setInterval` 驱动高频动画。
- [ ] 所有审批卡片、左滑忽略、Tab 切换、发送消息均已接入对应的 `expo-haptics` 触觉反馈。
- [ ] 在无后端状态下，使用内置 Mock 数据与 Dev Simulator 即可完整跑通“发送消息 -> 流式回复 -> 审批确认 -> 查看 Artifact -> 模拟离家降雨主动提醒”闭环。

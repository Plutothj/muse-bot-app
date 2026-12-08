# 去底部 TabBar 改造方案：左侧抽屉导航与极致沉浸式对话重构规范

> **改造动机**：在 AI 对话主屏中，底部「多功能输入框胶囊」与「悬浮 5 TabBar 胶囊」上下叠放会产生强烈的视觉压迫感（双药丸叠罗汉），即便做成自动隐藏也会在聚焦/失焦时造成跳动与割裂。  
> **最终定案**：**彻底移除底部 TabBar**，向 ChatGPT / Claude / Gemini 移动端旗舰范式看齐——主屏底部只保留**唯一主角（多功能输入框）**，将「主对话 / 想法 / 目标 / 简报 / 资产库」与「侧边对话」统一优雅收敛至**左侧滑出抽屉（Drawer）**。

---

## 1. 改造前后对比

| 维度 | 改造前（双底栏方案） | 改造后（纯净左侧抽屉方案） |
| :--- | :--- | :--- |
| **主对话底部区域** | 输入框 + 5 TabBar 叠放，需复杂高度计算与自动隐藏 | **仅保留多功能输入框**，自然贴合 `insets.bottom + 10`，视野多出 `76px` |
| **键盘弹出体验** | 需同步隐藏 TabBar + 动态改 Composer 边距，易闪跳 | `KeyboardStickyView` 直接跟手贴紧键盘顶边，**100% 丝滑零跳动** |
| **模块与侧边对话入口** | 分裂在底部 5 Tab 与左上角抽屉两个地方 | **统一收敛在左侧抽屉**，支持点击左上角按钮或**屏幕右滑手势**随时拉出 |
| **路由骨架** | `app/(tabs)/_layout.tsx` | `app/(drawer)/_layout.tsx`（基于 `expo-router/drawer`） |

---

## 2. Expo Router 路由与依赖改造

### 2.1 安装抽屉导航依赖
```bash
npx expo install @react-navigation/drawer react-native-gesture-handler react-native-reanimated
```

### 2.2 新目录结构（删除 `app/(tabs)/`）
```text
app/
├── _layout.tsx                 # Root Stack (Onboarding / Drawer / Voice / Artifact / Settings)
├── (onboarding)/               # 4 步引导（完成后 router.replace('/(drawer)')）
├── (drawer)/                   # 【新】统一左侧抽屉主容器（无底部 TabBar）
│   ├── _layout.tsx             # 配置 Drawer + CustomDrawerContent + 右滑手势
│   ├── index.tsx               # 默认首屏：主对话 & 侧边对话 (Chat)
│   ├── ideas.tsx               # 想法 Ideas
│   ├── goals.tsx               # 目标 Goals
│   ├── feed.tsx                # 简报 Feed
│   └── library.tsx             # 资产库 Library
├── voice.tsx                   # 全屏 Modal：三态实时语音
├── browser-takeover.tsx        # 全屏 Modal：云端浏览器接管
├── artifact/[id].tsx           # 全屏 Modal：Artifact 交互查看器
└── settings/                   # 设置、Android 无障碍权限、记忆与感知中心
```

---

## 3. 全新左侧抽屉 UI 设计规范（`CustomDrawerContent.tsx`）

抽屉宽度为屏幕宽度的 **`82%`（最大 `320px`）**，背景 Light `#F6F7F9` / Dark `#12141A`，展开时主界面叠加柔和遮罩并支持轻微视差位移（`drawerType: 'slide'`）。

```text
┌──────────────────────────────────┐
│  [🔍 搜索对话与资产...]   [ + ]   │  ← 1. 顶部搜索框 (直连 expo-sqlite) + 新建侧边对话
├──────────────────────────────────┤
│  💬  主对话 (Muse)         ● 2   │  ← 2. 核心空间导航区（原底部 5 Tab 收敛于此）
│  ✨  想法 (Ideas)            3   │     选中态：浅蓝底 #EBF3FF + 蓝字 #0064E0
│  🎯  目标 (Goals)          67%   │     无黑色重按钮，单行高度 44px，圆角 14px
│  📰  简报 (Feed)             ●   │
│  📚  资产库 (Library)            │
├──────────────────────────────────┤
│  侧边对话                         │  ← 3. 可滚动侧边对话区（独立上下文，共享全局记忆）
│  • 东京 5 日赏樱行程              │
│  • 12 月订阅与账单审计       ●   │     绿点=后台运行中，琥珀点=待审批
│  • 半马训练配速复盘               │
├──────────────────────────────────┤
│  [头像] 我的设置 & 感知权限   ⚙️  │  ← 4. 底部常驻栏（直达 /settings 与隐身开关）
└──────────────────────────────────┘
```

### 4 大分区详细交互与视觉规范
1. **顶部搜索与新建栏**：
   - 搜索框圆角 `9999px`、高 `38px`，Light `#FFFFFF` / Dark `#181B22`，点击展开本地历史消息与 Artifact 实时搜索；
   - 右侧 `+` 按钮（`38×38px`，BG `#EBF3FF`，Icon `SquarePen` `#0064E0`）：一键新建侧边对话并自动关闭抽屉聚焦输入框。
2. **核心空间导航区（原 5 Tab）**：
   - 每行高 `44px`、圆角 `14px`、内边距 `12px`；
   - **选中态**：Light BG `#EBF3FF` + 文字/Icon `#0064E0`；Dark BG `#172554` + 文字/Icon `#60A5FA`；
   - **未选中态**：BG `transparent` + 文字 `#111318` / `#F3F5F8` + Icon `#5B6270` / `#9CA3AF`；
   - **右侧轻量角标**：主对话显示运行中任务绿点、`Ideas` 显示新建议数、`Feed` 显示未读蓝点（进入后自动消除）。
3. **侧边对话列表区**：
   - `ScrollView` 独立滚动，支持长按弹出原生菜单（重命名、置顶、删除）。
   - 点击任意侧边对话 -> 更新 `activeThreadId` -> 导航至 `/(drawer)/index` 并平滑关闭抽屉。
4. **底部常驻设置栏**：
   - 顶部分割线 `1px borderSubtle`，点击整行进入 `/settings`；右侧可放一个小图标快捷显示当前 **Android 感知/无障碍运行状态**（绿点=守护中，灰点=隐身模式）。

---

## 4. 顶部栏与快捷返回闭环（防迷路、不漏消息）

1. **聚合角标防漏看**：
   - 顶部栏左上角的抽屉入口按钮（`PanelLeft` / `Menu`）右上角挂一个**聚合提醒点**——只要 `Feed` 有未读、或任意侧边对话有待审批任务，该点自动亮起（待审批为琥珀色 `#F59E0B`，普通未读为蓝色 `#0064E0`）。
2. **非对话页一键秒回主对话**：
   - 当用户在 `Ideas`、`Goals`、`Feed` 或 `Library` 页面时：
     - 左上角：仍是抽屉按钮（同时全屏支持从左边缘右滑打开抽屉）；
     - 右上角：放一个轻巧的 **`MessageCircle`「回到对话」** 图标按钮，点一下立刻切回主对话，操作路径永远不超过 1 步。

---

## 5. 给 Coding Agent 的精确清理与重构步骤

1. **删除旧 Tab 架构**：
   - 移除 `app/(tabs)/_layout.tsx` 及自定义 `FloatingTabBar` 组件。
   - 移除 `MultiFunctionalComposer` 中所有 `onTabBarVisibilityChange`、`TAB_BAR_HEIGHT` 避让计算和条件隐藏逻辑。
2. **简化输入框底部布局**：
   - 主对话页底部只保留 `KeyboardStickyView` 包裹的 `MultiFunctionalComposer`，静态底部边距直接固定为 `paddingBottom: Math.max(insets.bottom, 12)`，彻底告别双层重叠与高度跳变。
3. **接入 `app/(drawer)/_layout.tsx`**：
   - 配置 `screenOptions={{ headerShown: false, drawerType: 'slide', swipeEdgeWidth: 64, drawerStyle: { width: '82%', maxWidth: 320 } }}`。
   - 编写 `src/components/navigation/CustomDrawerContent.tsx`，实现上述 4 层分区与未读聚合角标。
4. **更新跳转路由**：
   - 将 Onboarding 完成、Ideas「交给我来做」、Goals「在对话中讨论」的跳转目标全部更新为 `/(drawer)`（或 `/(drawer)/index`）。

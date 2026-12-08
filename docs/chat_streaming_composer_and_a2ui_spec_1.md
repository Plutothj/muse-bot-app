# AI 对话流式渲染、多功能输入框与 A2UI 原生生成式 UI 工程规范

> **文档定位**：本规范补齐 AI 对话最核心的三块底层前端工程实现，专供 Coding Agent 在 Expo React Native (Android) 中落地 **60fps 防闪烁流式渲染**、**多功能 AI 输入框（Composer）** 以及 **Google A2UI v1.0 协议的 React Native 原生渲染器**。

## 1. 为什么不用传统聊天库？核心容器架构选型

* **明确弃用 `react-native-gifted-chat`**：其底层绑定旧版 `FlatList`，与 `react-native-keyboard-controller` 冲突，高频流式更新会引发整屏掉帧，且难以优雅扩展审批卡、实时浏览器预览与 A2UI 原生卡片。

* **推荐组合**：

  * 列表容器：`@shopify/flash-list`（支持 `getItemType` 按消息类型池化复用，防止富卡片错位）

  * 键盘贴合：`react-native-keyboard-controller`（`KeyboardStickyView` + `useReanimatedKeyboardAnimation`）

  * 流式传输：`react-native-sse`（或原生 `WebSocket`，同时承载 Token 流、工具进度与 A2UI JSON 帧）

  * 动效与手势：`moti` + `react-native-reanimated` (v3) + `@gorhom/bottom-sheet`

## 2. 60fps 流式渲染引擎（Anti-Flicker Streaming Markdown）

直接把 SSE 每个 Token 传给 Markdown 渲染器，会导致每分钟数千次全量 AST 重解析与布局跳动。必须实现以下 **4 层优化**：

### 2.1 Token 50ms 批处理缓冲（Stream Buffer）

在 SSE `onmessage` 回调中**严禁直接 `setState`**：

* 将收到的 delta chunk 先推入 `ref` 字符串缓冲池；

* 通过 `50ms` 节流器（或 `requestAnimationFrame` 隔帧）一次性批量刷新到 Zustand Store；

* 流结束（`[DONE]`）时立即强制 flush 剩余字符。

### 2.2 块级拆分记忆化（Block-Level Memoization）

将正在流式输出的 Markdown 文本按空行（`\n\n`）和代码块围栏（```` ``` ````）拆分为：

* **`stableBlocks[]`（已完成段落）**：全部用 `React.memo` 包裹，流式过程中**零重绘**。

* **`activeBlock`（最后一段正在生成的文本）**：全屏唯一动态重绘的节点，末尾挂载平滑呼吸光标（`MotiView` `opacity: 0.2 ↔ 1`）。

### 2.3 未闭合语法防闪烁补全（Incomplete Syntax Guard）

渲染 `activeBlock` 前，经过轻量预处理函数自动闭合未输完的语法，防止出现裸露的 `**` 或代码块跳闪：

* 统计 ```` ``` ```` 出现次数为奇数 -> 临时在末尾补 ```` \n```  ````；

* 统计 `**` 出现次数为奇数 -> 临时在末尾补 `**`；

* 代码块内置顶部语言标签 + **一键复制按钮**（`expo-clipboard` + `Haptics.ImpactFeedbackStyle.Light`）+ 横向 `ScrollView`。

### 2.4 智能吸底粘滞滚动（Smart Auto-Stick Scroll）

* 维护 `isAtBottomRef`（通过 `onScroll` 判断距底部 `< 80px`）。

* 仅当 `isAtBottomRef.current === true` 时，流式输出才自动跟随滚到底部。

* 若用户主动上滑翻看历史记录，立即停止强制滚动，并在输入框上方弹簧浮出胶囊按钮 `↓ 回到最新消息`。

## 3. 多功能 AI 输入框（Multi-Functional Composer）完整设计、依赖库与动效规范

### 3.1 专属第三方库清单（Expo Android）

| 能力模块 | 推荐库 | 安装命令 / 关键用途 |
| :--- | :--- | :--- |
| **键盘贴合与联动** | `react-native-keyboard-controller` | `KeyboardStickyView` + `useReanimatedKeyboardAnimation`，实现键盘弹出与 TabBar 下潜 120fps 同步 |
| **声明式弹簧动画** | `moti` + `react-native-reanimated` (v3) | `AnimatePresence` 控制上方槽位滑出、`LinearTransition` 驱动多行平滑增高、按钮三态 Morph |
| **实时语音听写 (STT)** | `expo-speech-recognition` | 调用 Android 原生流式语音转文字，提供实时 `volumechange` 分贝值驱动声波条动画（需 Development Build） |
| **附件选择与预览** | `expo-image-picker`, `expo-document-picker`, `expo-image` | 拍照、多图/截屏选择、PDF/文档上传与高性能圆角缩略图 |
| **剪贴板与触觉** | `expo-clipboard`, `expo-haptics` | 前台轻量正则匹配单号/航班胶囊；发送、录音、切换模式触觉反馈 |
| **草稿极速持久化** | `react-native-mmkv` | 按 `threadId` 同步保存未发送草稿与引用状态，切对话/杀进程不丢字 |

```bash
npx expo install expo-speech-recognition expo-image-picker expo-document-picker   expo-image expo-clipboard expo-haptics react-native-keyboard-controller
npm install moti react-native-mmkv lucide-react-native
```

---

### 3.2 像素级 UI 解剖图与精确尺寸/色值

```text
┌──────────────────────────────────────────────────────────┐
│ [浮层 Slot 1] / 快捷技能 或 @ 目标/资产 候选浮层（按需浮出）│  ← 圆角 20px, maxHeight 200px, 阴影
├──────────────────────────────────────────────────────────┤
│ [槽位 Slot 2] 📎 附件缩略图横向条 / 引用回复条 / 剪贴板胶囊 │  ← 内嵌或紧贴输入胶囊上方 8px
├──────────────────────────────────────────────────────────┤
│  ( + )   │  给 Muse 发消息... (自适应 1~5 行)   │ 🎤 │ 🔵↑ │  ← 主输入胶囊: 圆角 26px, padding 6px
└──────────────────────────────────────────────────────────┘
```

| 视觉元素 | 精确尺寸 / 圆角 | Light 模式色值 | Dark 模式色值 | Icon (`lucide-react-native`) |
| :--- | :--- | :--- | :--- | :--- |
| **主输入胶囊容器** | `minHeight: 48px`, `borderRadius: 26px`, `padding: 6px`, `marginHorizontal: 12px` | BG `#F1F3F6` / Border `1px #EAECEF`（聚焦态 `#BFDBFE`） | BG `#222631` / Border `1px #2E3443`（聚焦态 `#3B82F6`） | — |
| **多行 `TextInput`** | `minHeight: 36px`, `maxHeight: 116px` (5行), `fontSize: 15px`, `lineHeight: 20px`, `paddingVertical: 8px`, `textAlignVertical: 'center'` | 文字 `#111318` / Placeholder `#8E96A4`（Web 必须 `outlineStyle: 'none'`） | 文字 `#F3F5F8` / Placeholder `#6B7280` | — |
| **左侧 `+` 附件按钮** | `36×36px`, `borderRadius: 9999px` | BG `transparent`（按压 `#E5E7EB`） / Icon `#5B6270` | BG `transparent`（按压 `#2E3443`） / Icon `#9CA3AF` | `Plus` (`size: 20`, 展开时旋 `45deg`) |
| **右侧内联听写 Mic** | `34×34px`, `borderRadius: 9999px` | Icon `#5B6270`（听写态 BG `#FEE2E2`, Icon `#EF4444`） | Icon `#9CA3AF`（听写态 BG `#450A0A`, Icon `#F87171`） | `Mic` (`size: 19`) |
| **最右三态主按钮** | `36×36px`, `borderRadius: 9999px` | • 空闲：`#EBF3FF` / `#0064E0`<br>• 生成中：`#F3F4F6` / `#374151`<br>• 发送：`#0064E0` / `#FFFFFF` | • 空闲：`#172554` / `#60A5FA`<br>• 生成中：`#2E3443` / `#F3F5F8`<br>• 发送：`#3B82F6` / `#FFFFFF` | • 空闲：`AudioLines` (`18`)<br>• 生成中：`Square` (`14`, fill)<br>• 发送：`ArrowUp` (`18`, stroke `2.4`) |
| **附件缩略图卡片** | `64×64px`, `borderRadius: 14px`, 间距 `8px` | Border `1px #EAECEF`，右上角 `×` 圆形 `18×18` (`rgba(17,19,24,0.72)`) | Border `1px #3A4152`，右上角 `×` 圆形 `18×18` | `X` (`11`), `FileText` (`22`) |
| **引用回复条** | 高度 `40px`, `borderRadius: 14px`, 左竖条 `3px #0064E0` | BG `#F6F7F9` / 文字 `#5B6270` | BG `#181B22` / 文字 `#9CA3AF` | `CornerDownRight` (`14`), `X` (`15`) |
| **`/` `@` 提及浮层** | `borderRadius: 20px`, 单项高 `44px`, `maxHeight: 200px` | BG `#FFFFFF` / Border `#EAECEF` / 选中高亮 `#EBF3FF` | BG `#181B22` / Border `#262B36` / 选中高亮 `#172554` | `Sparkles` / `Target` / `Layers` |

---

### 3.3 8 大核心微交互动效配方（精确到 Moti / Reanimated 参数）

1. **底部 TabBar 分时机隐藏与防重叠（解决双层叠罗汉）**：
   - **隐藏条件**：满足 `isKeyboardVisible || isComposerFocused || mode === 'dictating' || isAttachOpen || isSlashOpen || isSideChat` 任一条件时，TabBar 立即隐藏。
   - **动效配方**：TabBar 外层用 `MotiView` 执行 `animate={{ translateY: isHidden ? 110 : 0, opacity: isHidden ? 0 : 1 }}` + `transition={{ type: 'spring', damping: 24, stiffness: 380, mass: 0.8 }}`，并设 `pointerEvents={isHidden ? 'none' : 'auto'}`。
   - **精确避让间距**：定义常量 `TAB_BAR_HEIGHT = 56`，`TAB_BAR_BOTTOM = insets.bottom + 10`，`GAP = 10`。TabBar 可见时，Composer 底部 `marginBottom` 弹簧动画至 `insets.bottom + 76`；TabBar 隐藏 / 键盘弹出时，同步平滑过渡至 `8px` 并由 `KeyboardStickyView` 紧贴键盘顶边。
2. **多行输入平滑增高**：
   - 输入框外层容器启用 Reanimated `layout={LinearTransition.springify().damping(24).stiffness(320)}`；用户输入换行时高度丝滑撑开（48px → 最高 128px），清空发送后弹簧回弹回单行，严禁闪跳。
3. **右侧主按钮三态 Morph（Voice ↔ Stop ↔ Send）**：
   - 包裹在 `<AnimatePresence exitBeforeEnter>` 内；切换瞬间旧图标 `scale: 1 -> 0.5, rotate: '-45deg', opacity: 0`，新图标 `scale: 0.5 -> 1, rotate: '0deg', opacity: 1`（`springSnappy`），触觉 `ImpactFeedbackStyle.Light`。
4. **左侧 `+` 按钮旋转与附件面板错峰入场**：
   - 点击 `+` 时图标 `rotate: isAttachOpen ? '45deg' : '0deg'`（`springSnappy`）；底部附件面板的 4 个快捷入口（拍照 / 截屏相册 / 文件 / 位置）依次以 `delay: index * 35`、`translateY: 16 -> 0, opacity: 0 -> 1` 错峰弹入。
5. **附件缩略图弹入与删除补位**：
   - 新增图片/PDF 时卡片以 `scale: 0.72 -> 1, opacity: 0 -> 1` 弹入，上传进度用 SVG 圆环平滑增长；点击右上角 `×` 卸载时触发 `scale: 0.6, opacity: 0`，右侧其余缩略图通过 `LinearTransition.springify()` 自动左移补位。
6. **引用条 / 剪贴板胶囊 / `/` `@` 浮层滑出**：
   - 使用 `<AnimatePresence>`：`from={{ opacity: 0, translateY: 12, scale: 0.97 }}` → `animate={{ opacity: 1, translateY: 0, scale: 1 }}` → `exit={{ opacity: 0, translateY: 8, scale: 0.97 }}`（`springSmooth`）。
7. **内联语音听写（Dictation）实时声波条**：
   - 点击内联 `Mic` 后，`TextInput` 区域平滑切换为 **7 根蓝色圆角声波柱**（高度 `6px ~ 26px`），由 `expo-speech-recognition` 的 `volumechange` 事件直接写入 Reanimated `useSharedValue` 在 UI Thread 实时跳动；识别出的文字实时预览在上方，点击右侧「✓」填入输入框继续编辑，或点击左侧「×」取消。
8. **非阻塞插队发送反馈**：
   - Agent 正在流式生成时，输入框**绝不禁用**；用户打字后右侧「停止方块」自动 Morph 为蓝色「发送上箭头」，点击后气泡立即带 `已排队` 标签弹簧上屏，输入栏立即清空并平滑缩回单行。

---

### 3.4 状态机与组件接口骨架（供 Agent 直接建文件）

```ts
// src/components/chat/composer/types.ts
export type ComposerMode = 'idle' | 'streaming' | 'typing' | 'dictating';

export interface ComposerAttachment {
  id: string;
  kind: 'image' | 'pdf' | 'file' | 'location';
  uri: string;
  name: string;
  uploadProgress: number; // 0 - 100
}

export interface QuoteReplyRef {
  messageId: string;
  role: 'user' | 'agent';
  previewText: string;
}

export interface MultiFunctionalComposerProps {
  threadId: string;
  isAgentStreaming: boolean;
  isSideChat: boolean;
  quoteReply: QuoteReplyRef | null;
  onClearQuote: () => void;
  onSend: (payload: {
    text: string;
    attachments: ComposerAttachment[];
    quoteMessageId?: string;
    mentionedIds?: string[];
  }) => void;
  onStopStreaming: () => void;
  onOpenRealtimeVoice: () => void;
  onTabBarVisibilityChange: (hidden: boolean) => void; // 联动全局 TabBar 下潜隐藏
}
```

---

## 4. A2UI v1.0 原生生成式 UI 引擎（Expo React Native 落地）

### 4.1 为什么引入 A2UI？与 Artifact 的边界划分

引入 Google 开源的 **A2UI（Agent-to-User Interface）v1.0 声明式 UI 协议**，让云端 Agent 不必在“死板的纯文字追问”和“厚重不安全的 HTML WebView”之间二选一：

| 场景类型 | 推荐呈现引擎 | 原因 | 
| ----- | ----- | ----- | 
| **表单收集、机票/餐厅预订筛选、动态打卡卡、多步问卷、定制化 HITL 审批卡** | **A2UI v1.0 原生渲染** | 纯 JSON 声明（零可执行代码、无 XSS 风险），直接映射原生组件，120fps 丝滑且自动继承 Light/Dark Design Tokens | 
| **复杂数据大屏、自由排版报告、自定义交互小游戏/HTML 工具** | **WebView 沙盒 Artifact** | 自由度最高，独立归档至 `Library` Tab | 

### 4.2 A2UI v1.0 核心协议流（JSON 邻接表 + JSON Pointer 双向绑定）

云端 Agent 通过同一条 SSE / WebSocket 通道流式下发 4 类 A2UI 消息：

1. **`createSurface`**：创建一块内联或弹窗 UI 区域（`surfaceId`），v1.0 支持首帧直接内嵌初始组件与数据模型，做到“单包秒出”。

2. **`updateComponents`**：下发扁平组件数组（Adjacency List，容器通过 `children: [id1, id2]` 引用子节点），支持流式增量追加。

3. **`updateDataModel`**：基于 **JSON Pointer (`RFC 6901`)**（如 `/booking/date`、`/booking/seats`）更新数据模型，所有绑定该路径的原生控件自动响应式刷新。

4. **`deleteSurface`**：任务结束或过期时移除对应 Surface。

用户操作任何 `TextField`、`Slider`、`CheckBox`、`ChoicePicker` 时，**仅在客户端本地更新 DataModel（零网络延迟）**；点击 `Button` 时，客户端将 `actionName` 与绑定的 DataModel 快照经 `callAgentFunction` / `userAction` 回传云端 Agent。

### 4.3 Expo React Native 组件注册表（`<A2UISurfaceRenderer />` Catalog）

Agent 只能引用以下白名单内的受信任原生组件，客户端通过 `ComponentRegistry` 1:1 映射为 NativeWind + Moti 组件：

| A2UI 标准组件 | React Native 原生映射实现 | 关键特性 | 
| ----- | ----- | ----- | 
| `Column` / `Row` / `Card` / `Divider` | `MotiView` (`flex-col` / `flex-row` / `rounded-[20px]` 卡片) | 自动套用 `bgSurface` 与 `borderSubtle` Token | 
| `List` | 基于 DataModel 数组路径的模板循环渲染 | 支持 `template: { componentId, dataBinding }` | 
| `Tabs` | 弹簧滑块分段器（复用本规范 `seg-slider` 动效） | 多视图切换不占聊天高度 | 
| `Text` / `Icon` / `Image` | `Text` (支持 `h1/h2/body/caption`) / `lucide-react-native` / `expo-image` | `Icon` 仅允许映射预定义 Lucide 图标名 | 
| `Button` | `MotiPressable`（`scale: 0.95` + `Haptics.Light`） | 支持 `primary`（Muse 蓝 `#0064E0`）与 `secondary/borderless` | 
| `CheckBox` / `ChoicePicker` | 自定义弹簧勾选框 / 横向胶囊单选或多选组 | 双向绑定 JSON Pointer 路径 | 
| `TextField` / `Slider` / `DateTimeInput` | 原生 `TextInput` / 滑块 / 日期时间选择器 | 内置本地校验函数（`required`, `email`, `regex`） | 
| `Modal` | `@gorhom/bottom-sheet` | 点击入口按钮丝滑拉起原生底部面板 | 

### 4.4 云端 Agent 下发 A2UI v1.0 协议示例（订餐确认卡片）

```
{
  "createSurface": {
    "surfaceId": "dinner_booking_01",
    "rootComponentId": "card_root",
    "components": [
      { "id": "card_root", "component": "Card", "child": "col_main" },
      { "id": "col_main", "component": "Column", "children": ["txt_title", "picker_time", "slider_guests", "row_actions"] },
      { "id": "txt_title", "component": "Text", "text": { "literalString": "确认今晚静安餐厅订位" }, "usageHint": "h2" },
      {
        "id": "picker_time",
        "component": "ChoicePicker",
        "label": { "literalString": "选择时段" },
        "options": ["18:30", "19:00", "19:30", "20:00"],
        "selection": { "path": "/booking/time" }
      },
      {
        "id": "slider_guests",
        "component": "Slider",
        "label": { "literalString": "用餐人数" },
        "min": 1, "max": 8,
        "value": { "path": "/booking/guests" }
      },
      { "id": "row_actions", "component": "Row", "children": ["btn_cancel", "btn_confirm"] },
      { "id": "btn_cancel", "component": "Button", "variant": "borderless", "label": { "literalString": "换一家" }, "action": { "name": "change_restaurant" } },
      {
        "id": "btn_confirm",
        "component": "Button",
        "variant": "primary",
        "label": { "literalString": "确认订位" },
        "action": { "name": "submit_booking", "context": { "time": { "path": "/booking/time" }, "guests": { "path": "/booking/guests" } } }
      }
    ],
    "dataModel": {
      "booking": { "time": "19:00", "guests": 2 }
    }
  }
}

```

### 4.5 给 Coding Agent 的核心目录与实施步骤

在 `src/components/a2ui/` 下新增 4 个文件即可跑通：

1. `jsonPointer.ts`：实现 RFC 6901 `getByPointer(obj, '/booking/time')` 与 `setByPointer(obj, path, val)`（\~40 行纯 TS）。

2. `useA2UIStore.ts`：Zustand 管理 `surfaces: Record<surfaceId, { componentsMap, dataModel, rootId }>`，处理 `createSurface / updateComponents / updateDataModel / deleteSurface`。

3. `catalog.tsx`：将上述 16 个 A2UI 标准组件注册为 NativeWind + Moti 原生组件。

4. `A2UISurfaceRenderer.tsx`：作为第 8 类消息卡片（`kind: 'a2ui_surface'`）嵌入主对话 `FlashList`，遇到未知组件类型时优雅降级为纯文本摘要，确保永不白屏崩溃。
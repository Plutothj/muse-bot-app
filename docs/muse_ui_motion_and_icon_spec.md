# Muse 风格个人助理 App — 按钮色值、Icon 选型与丝滑动效规范（Motion Spec）

> **为什么现在的 RN 交互会显得“僵硬”？**  
> 只装 `react-native-reanimated` 时，AI Coding Agent 默认仍会写静态 `View` 或生硬的 `Animated.timing`（线性渐变、无弹簧惯性、组件卸载瞬间消失）。要达到 **iOS 原生 / Meta Muse 级的丝滑手感**，必须引入声明式动画库 **`moti`**（React Native 版的 Framer Motion，底层 100% 跑在 Reanimated UI Thread）+ **Reanimated 3 Layout Animations** + **原生触觉/轻弹窗库**。

---

## 1. 必补动画与微交互库清单（解决僵硬感）

```bash
# 1. 声明式弹簧动画引擎（核心！相当于 Web 端的 Framer Motion）
npm install moti

# 2. 矢量微动效（头像微表情、审批成功打勾、加载态）
npx expo install lottie-react-native

# 3. 原生级弹簧 Toast 提示（如“已忽略 · 撤销”）与原生系统长按菜单
npm install burnt zeego
```

### 全局统一物理弹簧预设（`src/theme/motion.ts`）
禁止在代码里随意写 `duration: 200` 的线性动画，所有交互必须从以下 5 档物理曲线中选择：

```ts
// src/theme/motion.ts
export const MotionPresets = {
  // 按钮按压、胶囊切换、Checkbox、Send↔Voice 变形（脆爽无多余晃动）
  springSnappy: { type: 'spring' as const, damping: 24, stiffness: 380, mass: 0.8 },
  // 聊天气泡入场、卡片展开/收起、Tab 指示器滑动（自然跟手）
  springSmooth: { type: 'spring' as const, damping: 22, stiffness: 260, mass: 0.9 },
  // BottomSheet、Side Drawer、全屏 Modal 弹出（沉稳有阻尼感）
  springSheet:  { type: 'spring' as const, damping: 28, stiffness: 240, mass: 1.0 },
  // 灵动岛展开、成功徽章弹跳（带一丝轻盈回弹）
  springBouncy: { type: 'spring' as const, damping: 16, stiffness: 300, mass: 0.85 },
  // 语音球、光环呼吸（柔和有机）
  timingBreath: { type: 'timing' as const, duration: 2400 },
};
```

---

## 2. 全量按钮颜色定义表（精确到每一态、双主题）

> 按压态统一叠加 **`scale: 0.96`**（使用 `MotiPressable` + `MotionPresets.springSnappy`），禁用态统一 `opacity: 0.42`。

| 按钮名称 | 位置 | Light 默认 (BG / 文字 / 描边) | Light 按压态 BG | Dark 默认 (BG / 文字 / 描边) | Dark 按压态 BG | 圆角 / 高度 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **发送按钮 (Send)** | 底部输入栏右 | `#111318` / `#FFFFFF` / 无 | `#2B303B` | `#3B82F6` / `#FFFFFF` / 无 | `#2563EB` | `9999px` / `36×36` |
| **语音模式入口 (Voice Orb Btn)** | 底部输入栏空态 / 顶栏右 | `#EBF3FF` / `#0064E0` / 无 | `#D6E7FF` | `#172554` / `#60A5FA` / 无 | `#1E3A8A` | `9999px` / `36×36` |
| **附件按钮 (`+`)** | 底部输入栏左 | `#F1F3F6` / `#374151` / 无 | `#E5E7EB` | `#222631` / `#D1D5DB` / 无 | `#2E3443` | `9999px` / `36×36` |
| **顶栏图标按钮 (抽屉/设置)** | 全局顶部栏 | `transparent` / `#111318` / 无 | `#F1F3F6` | `transparent` / `#F3F5F8` / 无 | `#222631` | `9999px` / `38×38` |
| **审批主按钮 (`批准执行`)** | HITL Approval Card | `#0064E0` / `#FFFFFF` / 无 | `#0050B3` | `#3B82F6` / `#FFFFFF` / 无 | `#2563EB` | `12px` / `40px` |
| **审批次按钮 (`拒绝`)** | HITL Approval Card | `#F3F4F6` / `#374151` / `#E5E7EB` | `#E5E7EB` | `#222631` / `#D1D5DB` / `#374151` | `#2E3443` | `12px` / `40px` |
| **权限范围胶囊 (选中态)** | HITL Scope Picker | `#111318` / `#FFFFFF` / 无 | `#1F2937` | `#F3F5F8` / `#0B0C0F` / 无 | `#E5E7EB` | `9999px` / `28px` |
| **权限范围胶囊 (未选态)** | HITL Scope Picker | `#F6F7F9` / `#5B6270` / `#EAECEF` | `#EAECEF` | `#181B22` / `#9CA3AF` / `#262B36` | `#222631` | `9999px` / `28px` |
| **接管浏览器 (`接管操作`)** | Live Browser Card | `#111318` / `#FFFFFF` / 无 | `#2B303B` | `#F3F5F8` / `#0B0C0F` / 无 | `#D1D5DB` | `9999px` / `32px` |
| **打开 Artifact (`打开查看`)** | Artifact Card | `#EBF3FF` / `#0064E0` / 无 | `#DBEAFE` | `#172554` / `#60A5FA` / 无 | `#1E3A8A` | `9999px` / `32px` |
| **Idea 执行按钮 (`交给我来做`)** | Ideas Card | `#111318` / `#FFFFFF` / 无 | `#2B303B` | `#3B82F6` / `#FFFFFF` / 无 | `#2563EB` | `12px` / `38px` |
| **Idea 忽略按钮 (`暂不需要`)** | Ideas Card | `transparent` / `#5B6270` / `#EAECEF` | `#F3F4F6` | `transparent` / `#9CA3AF` / `#262B36` | `#222631` | `12px` / `38px` |
| **危险/撤销 (`挂断`/`撤销权限`)** | Voice / Permissions | `#FEE2E2` / `#DC2626` / 无（挂断实心 `#EF4444` / `#FFF`） | `#FECACA` / `#DC2626` | `#450A0A` / `#F87171` / 无（挂断实心 `#EF4444`） | `#7F1D1D` / `#DC2626` | `9999px` / `32px` 或 `56×56` |
| **底部 TabBar (激活态)** | 全局底栏 | 滑块 `#111318` (8% 透明) / 图标 `#111318` | — | 滑块 `#FFFFFF` (12% 透明) / 图标 `#F3F5F8` | — | `9999px` / `44px` |
| **底部 TabBar (未激活态)** | 全局底栏 | `transparent` / `#8E96A4` | — | `transparent` / `#6B7280` | — | `9999px` / `44px` |

---

## 3. 全量 Icon 选型规范（统一 `lucide-react-native`）

统一参数：**常规图标 `strokeWidth={1.85}`，小号徽章图标 `strokeWidth={2.0}`**；禁用多套图标库混用。

| 模块 / 功能 | `lucide-react-native` 组件名 | 尺寸 (`size`) | 色彩 Token / 特殊状态 |
| :--- | :--- | :--- | :--- |
| **Tab 1：对话 (Chat)** | `MessageCircle` | `22` | 激活态 `textPrimary` + 轻填充，未激活 `textTertiary` |
| **Tab 2：想法 (Ideas)** | `Sparkles` | `22` | 同上 |
| **Tab 3：目标 (Goals)** | `Target` | `22` | 同上 |
| **Tab 4：动态 (Feed)** | `Newspaper` | `22` | 同上（有未读时右上角 `6×6` `#0064E0` 蓝点） |
| **Tab 5：资产库 (Library)** | `Layers` | `22` | 同上 |
| **侧边对话抽屉入口** | `PanelLeft` | `21` | `textPrimary`（后台运行时右上角呼吸绿点 `#10B981`） |
| **实时语音入口** | `AudioLines` | `20` | `accentPrimary` |
| **设置入口** | `SlidersHorizontal` | `20` | `textPrimary` |
| **添加附件** | `Plus` | `20` | `textSecondary`（展开附件面板时旋转 `45deg` 变 `×`） |
| **发送消息** | `ArrowUp` | `18` | `#FFFFFF`（`strokeWidth={2.4}`） |
| **语音听写** | `Mic` | `19` | `textSecondary`（录音态 `#EF4444` 脉冲） |
| **展开/折叠进度胶囊** | `ChevronDown` | `16` | `textSecondary`（展开时弹簧旋转 `180deg`） |
| **审批风险/盾牌** | `ShieldAlert` | `18` | `#F59E0B`（批准后变为 `CheckCircle2` `#10B981`） |
| **实时浏览器接管** | `Globe` + `ExternalLink` | `16` / `14` | `textPrimary` / `statusRunning` LIVE 呼吸点 |
| **Artifact 类型图标** | `LayoutDashboard` (Web) / `FileSpreadsheet` (表) / `FileText` (文) | `20` | `accentPrimary` |
| **主动触达标识** | `Sparkles` | `13` | 虹彩渐变色 `#4F46E5` |
| **语音挂断 / 静音** | `PhoneOff` / `MicOff` | `24` / `22` | `#FFFFFF` / `textPrimary` |
| **Jarvis 端侧感知图标** | `MapPin` (围栏) / `Footprints` (步数) / `BatteryWarning` (电量) / `Package` (快递) / `CloudRain` (天气) / `Nfc` (NFC) | `16` | 对应状态语义色 |

---

## 4. 核心微交互动效清单（1:1 丝滑实现配方）

Coding Agent 实现以下 12 个核心交互时，必须严格使用对应的 **Moti / Reanimated 3** 配方与触觉反馈：

1. **TabBar 悬浮胶囊滑块**：点击 Tab 时，底部高亮背景药丸使用 `MotiView` 的 `animate={{ translateX: activeIndex * tabWidth }}` + `springSmooth` 平滑滑移，图标同步 `scale: 0.88 -> 1.05 -> 1`；触觉 `Haptics.ImpactFeedbackStyle.Light`。
2. **聊天气泡入场与布局重排**：新消息气泡使用 Reanimated `entering={FadeInUp.springify().damping(22).stiffness(260).withInitialValues({ transform: [{ translateY: 14 }, { scale: 0.96 }] })}`；列表整体开启 `layout={LinearTransition.springify().damping(24)}`。
3. **语音按钮 ↔ 发送按钮 Morph**：输入框文字从空变为非空时，使用 `<AnimatePresence exitBeforeEnter>`，语音按钮 `scale: 1 -> 0.5, rotate: '0deg' -> '-45deg', opacity: 0`，发送按钮 `scale: 0.5 -> 1, rotate: '45deg' -> '0deg', opacity: 1`（`springSnappy`）。
4. **顶部 Muse 头像运行光环**：`agentStatus !== 'idle'` 时，头像外圈 `LinearGradient` 边框通过 `useSharedValue` + `withRepeat(withTiming(360, { duration: 2600, easing: Easing.linear }), -1)` 在 UI Thread 无限丝滑旋转；空闲时平滑淡出。
5. **顶部实时状态文字翻滚（Status Ticker）**：状态文案切换时，旧文案 `translateY: 0 -> -10, opacity: 1 -> 0`，新文案 `translateY: 10 -> 0, opacity: 0 -> 1`（`220ms` ease-out），像机场翻页牌一样丝滑。
6. **Tool Progress 折叠胶囊**：点击后内容区用 `MotiView` 动画展开高度与透明度，右侧 `ChevronDown` 同步 `rotate: '180deg'`（`springSmooth`）。
7. **HITL 审批卡片批准/拒绝形变**：点击「批准执行」-> `NotificationFeedbackType.Success` -> 按钮先变 Spinner（`450ms`）-> 整张大卡片通过 `layout={LinearTransition.springify()}` 平滑收缩为单行紧凑绿勾确认条（高度由 ~210px 丝滑收至 52px），彻底消除生硬跳变。
8. **Side Chats 侧边抽屉视差**：右滑拉出抽屉时，主界面同步 `translateX: 0 -> 260, scale: 1 -> 0.95, borderRadius: 0 -> 28`（iOS 级视差缩放），伴随背景遮罩 `opacity: 0 -> 0.35`。
9. **Activity & Permissions BottomSheet**：点击顶部头像后，Sheet 以 `springSheet` 阻尼弹出，顶部分段器（Activity / Permissions）的白色背景滑块同样用 `translateX` 弹簧滑动切换。
10. **Idea 卡片左滑/点击忽略 + Undo Toast**：忽略卡片先水平滑出 `translateX: -120, opacity: 0`，随后高度弹簧归零（`height: 0, marginBottom: 0`），下方卡片丝滑补位，同时底部弹出可点击「撤销」的胶囊 Toast。
11. **Goal 环形进度条动态绘制**：勾选任一 Checklist 子项时，Skia / SVG `strokeDashoffset` 通过 `withSpring` 丝滑增长，数字百分比同步递增，触觉 `Light`。
12. **Realtime Voice 流体光球（Voice Orb）**：由 3 层叠加的径向渐变球体组成，随模拟音量/语音状态在 `scale(0.95 ~ 1.18)` 与有机 `borderRadius` 之间连续形变；切换 `全屏 / 伴随对话 / 仅语音` 三态时，光球使用 Shared Layout 动画从中央大球丝滑缩小位移到顶部小窗。

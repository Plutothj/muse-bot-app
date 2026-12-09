# Muse App（Android 版）— 全尺寸屏幕自适应与响应式布局规范

> **文档定位**：为 Muse Android 客户端确立统一的屏幕自适应架构，覆盖小屏直板机、常规手机、Android 分屏/自由浮窗、折叠屏开合态、平板横竖屏及系统大字体模式，确保在所有窗口尺寸下保持 Apple 级精致排版、零爆版、零重叠。
> **关联基线**：严格对齐 `FINAL_ARCHITECTURE_LOCK_IN.md`、`APPLE_GRADE_UI_POLISH_SPEC.md` 与 `NAVIGATION_DRAWER_REFACTOR_SPEC.md`。

---

## 1. 核心原则与技术选型拍板

### 1.1 为什么“固定精致字号 + 响应式断点”优于“等比放大”
- **严禁使用等比缩放库**（如 `react-native-size-matters`、`react-native-responsive-screen` 的 `scale()` / `wp()`）：在折叠屏展开或平板上把所有字号、圆角、按钮按屏幕宽度等比放大，会直接变成“老年机”观感，彻底破坏简约高级感。
- **Android 16 大屏强制适配现实**：自 Android 16 起，系统在最小宽度 `≥ 600dp` 的大屏与折叠屏设备上会忽略 `screenOrientation` 与 `resizableActivity` 竖屏锁定（详见 [Android Window Size Classes 官方指南](https://developer.android.com/develop/adaptive-apps/guides/use-window-size-classes)）。App 必须按**当前窗口尺寸**动态适配，而不是假设永远是竖屏手机。

### 1.2 最终技术组合（零新增 C++ 编译负担）

| 层级 | 最终拍板 | 理由 |
| :--- | :--- | :--- |
| **窗口尺寸监听** | RN 内置 **`useWindowDimensions()`** + 统一 `useWindowClass()` Hook | 折叠屏开合、旋转、分屏拖动实时响应；零依赖 |
| **断点样式层** | **`NativeWind`** 响应式前缀（`sm:` / `md:` / `lg:`）与 `@media (min-width)`（[NativeWind Responsive Docs](https://www.nativewind.dev/v5/core-concepts/responsive-design)） | 已在技术栈中，窗口尺寸变化自动更新样式，无额外 C++ 模块（避免加重 Windows CMake 构建负担） |
| **安全区与全面屏** | **`react-native-safe-area-context`** + `android/gradle.properties` 开启 `edgeToEdgeEnabled=true` | 统一避让挖孔屏、状态栏与底部手势条 |
| **键盘动态避让** | **`react-native-keyboard-controller`** | 禁用原生 `KeyboardAvoidingView`，全机型键盘抬升零跳动 |
| **字体缩放护栏** | 全局封装 **`<MuseText>`**（按语义分层锁定 `maxFontSizeMultiplier`） | 兼顾无障碍大字体与顶栏/胶囊按钮不换行爆版 |

> **关于 `react-native-unistyles v3`**：它依赖 C++/JSI 与 `react-native-nitro-modules`，性能和开发体验都很优秀；但考虑到当前项目在 Windows 下对 CMake 原生编译较敏感且已使用 NativeWind，**当前阶段不引入**，保留作为未来纯 `StyleSheet` 重构时的备选。

---

## 2. 窗口分级标准与 `useWindowClass()` 基准实现

严格对齐 Google Material 3 **Window Size Classes**，同时区分**宽度分级**与**高度分级**（防止横屏手机被误判为平板而强行切双栏）：

| 窗口宽度区间 | 宽度分级 (`widthClass`) | 典型形态 | 高度分级 (`heightClass`) |
| :--- | :--- | :--- | :--- |
| `< 600dp` | `compact` | 常规手机竖屏、分屏窄窗 | `compact`: `< 480dp`（横屏手机 / 矮小窗） |
| `600dp – 839dp` | `medium` | 折叠屏展开竖屏、小平板竖屏、大屏手机横屏 | `medium`: `480dp – 899dp`（常规手机竖屏 / 平板横屏） |
| `≥ 840dp` | `expanded` | 大平板横屏、折叠屏大内屏横屏、桌面浮窗 | `expanded`: `≥ 900dp`（平板竖屏） |

### 2.1 标准 Hook：`src/hooks/useWindowClass.ts`

全项目统一通过此 Hook 获取布局决策参数，**严禁在业务组件里散落写 `width > 700` 等魔法数字**：

```ts
import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

export type WindowSizeClass = 'compact' | 'medium' | 'expanded';

export interface WindowLayoutMetrics {
  width: number;
  height: number;
  widthClass: WindowSizeClass;
  heightClass: WindowSizeClass;
  /** 仅在宽屏且非矮屏（排除横屏手机）时启用常驻左抽屉 */
  usePermanentDrawer: boolean;
  /** 聊天流与表单区最大阅读宽度 */
  contentMaxWidth: number | '100%';
  /** 卡片列表（Goals / Ideas / Workflows）列数 */
  gridColumns: 1 | 2 | 3;
  /** 弹窗 / BottomSheet 最大宽度 */
  sheetMaxWidth: number | '100%';
  /** 页面水平安全留白 */
  horizontalPadding: number;
  /** 是否处于横屏手机矮窗口（需要收紧垂直留白） */
  isCompactHeight: boolean;
}

export function useWindowClass(): WindowLayoutMetrics {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const widthClass: WindowSizeClass =
      width >= 840 ? 'expanded' : width >= 600 ? 'medium' : 'compact';
    const heightClass: WindowSizeClass =
      height >= 900 ? 'expanded' : height >= 480 ? 'medium' : 'compact';

    const isCompactHeight = heightClass === 'compact';
    const usePermanentDrawer = widthClass === 'expanded' && !isCompactHeight;

    return {
      width,
      height,
      widthClass,
      heightClass,
      usePermanentDrawer,
      contentMaxWidth: widthClass === 'compact' ? '100%' : 680,
      gridColumns: widthClass === 'expanded' ? 3 : widthClass === 'medium' ? 2 : 1,
      sheetMaxWidth: widthClass === 'compact' ? '100%' : 520,
      horizontalPadding: widthClass === 'compact' ? 16 : 24,
      isCompactHeight,
    };
  }, [width, height]);
}
```

---

## 3. Muse 核心页面自适应布局矩阵

| 页面 / 模块 | `compact`（手机 / 窄分屏） | `medium`（折叠屏展开 / 小平板） | `expanded`（大平板 / 宽屏） |
| :--- | :--- | :--- | :--- |
| **导航抽屉（`expo-router/drawer`）** | `drawerType: 'slide'` 滑出覆盖，宽度 `min(82%, 310dp)` | `drawerType: 'slide'` 滑出覆盖，宽度 `300dp` | 非矮屏自动切换为 **`drawerType: 'permanent'` 常驻左栏（`280dp`）**，隐藏顶栏左上角菜单图标 |
| **主对话流（Chat）** | 全宽流；用户气泡 `maxWidth: 72%`，Muse 轨道 `maxWidth: 82%` | 外层居中限宽 **`maxWidth: 680dp`**，避免单行文本过长影响阅读节奏 | 右侧主区居中限宽 **`maxWidth: 680dp`**（大屏留白通透） |
| **底部输入栏（Composer）** | 左右距边缘 `12dp` 悬浮毛玻璃胶囊 | 与聊天流同宽居中（`maxWidth: 680dp`） | 与聊天流同宽居中（`maxWidth: 680dp`） |
| **Ideas / Goals / Workflows 列表** | 单列卡片列表（`1` 列） | 双列网格（`2` 列，间距 `12dp`） | 双列或三列网格（`2–3` 列，外层限宽 `960dp`） |
| **审批卡 / A2UI 表单 / BottomSheet** | 底部全宽圆角抽屉 | 居中限宽 `maxWidth: 520dp` 圆角弹卡 | 居中限宽 `maxWidth: 520dp` 圆角弹卡 |
| **顶栏（`MuseHeader`）与 `MuseBall`** | 固定精致物理尺寸（`MuseBall` 顶栏 `36dp`），顶部严格加 `insets.top` | 尺寸不变，不随屏宽放大 | 常驻抽屉展开时隐藏左上角抽屉按钮，标题左对齐 |
| **欢迎 / Onboarding 页** | 垂直单列，小屏/矮屏自动包裹 `ScrollView` 防底部按钮裁切 | 居中限宽 `maxWidth: 460dp`，上下呼吸留白加大 | 居中限宽 `maxWidth: 460dp` |

### 3.1 常驻抽屉切换示例（`app/(drawer)/_layout.tsx`）

```tsx
const { usePermanentDrawer } = useWindowClass();

<Drawer
  screenOptions={{
    headerShown: false,
    drawerType: usePermanentDrawer ? 'permanent' : 'slide',
    drawerStyle: {
      width: usePermanentDrawer ? 280 : 300,
      borderRightWidth: usePermanentDrawer ? 0.5 : 0,
      borderRightColor: colors.hairline,
    },
    overlayColor: usePermanentDrawer ? 'transparent' : 'rgba(15, 23, 42, 0.24)',
  }}
/>
```

---

## 4. 系统字体缩放护栏（`<MuseText>` 规范）

Android 用户常开启 120%–150% 系统大字体。不加限制会导致顶栏状态文案、胶囊按钮和 Tab 标签换行截断。全项目文本统一使用封装组件 `src/components/ui/MuseText.tsx`，按语义分层设定 `maxFontSizeMultiplier`：

| `variant` 类型 | `maxFontSizeMultiplier` | 适用元素 |
| :--- | :--- | :--- |
| `body` | `1.35` | 聊天消息正文、卡片说明、长文本段落（优先保障阅读无障碍） |
| `title` | `1.25` | 页面主标题、卡片标题、审批标题 |
| `chrome` | `1.15` | 顶栏 `Muse` 标题、顶栏副状态文案、抽屉菜单项 |
| `control` | `1.1` | 按钮文字、状态胶囊（`需审批` / `LIVE`）、时间戳、角标数字 |

### 4.1 基准组件：`src/components/ui/MuseText.tsx`

```tsx
import React from 'react';
import { Text, TextProps } from 'react-native';

export type MuseTextVariant = 'body' | 'title' | 'chrome' | 'control';

const MAX_FONT_SCALE: Record<MuseTextVariant, number> = {
  body: 1.35,
  title: 1.25,
  chrome: 1.15,
  control: 1.1,
};

export interface MuseTextProps extends TextProps {
  variant?: MuseTextVariant;
}

export function MuseText({
  variant = 'body',
  maxFontSizeMultiplier,
  allowFontScaling = true,
  ...rest
}: MuseTextProps) {
  return (
    <Text
      allowFontScaling={allowFontScaling}
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? MAX_FONT_SCALE[variant]}
      {...rest}
    />
  );
}
```

> **防垂直裁切铁律**（复盘 `MuseHeader` 踩坑）：
> 1. 在纵向 `View` 容器内，**禁止给单行 `<Text>` 设置 `flex: 1`**（会导致高度被挤压裁切）；横向同行省略时，应给包裹它的容器或文字设 `flexShrink: 1` + `numberOfLines={1}` + `ellipsizeMode="tail"`。
> 2. 所有顶栏、按钮胶囊优先用 **`minHeight` + `paddingVertical`** 撑开高度，**不要写死 `height: 18` 或过小 `lineHeight`**，防止大字体或中文字体基线被削顶/削底。

---

## 5. 反模式红线（Coding Agent 代码审查必查）

1. **禁止模块顶层调用 `Dimensions.get('window')`**：折叠屏开合或分屏缩放后数值永久过期；一律改用 `useWindowDimensions()` 或 `useWindowClass()`。
2. **禁止写死大容器固定像素宽**（如 `width: 350`）：窄分屏会直接溢出屏幕；一律改用 `width: '100%'` + `maxWidth` 或 `flex: 1`。
3. **禁止用 `Platform.isPad` 或启动时一次性 `isTablet` 变量**：平板分屏时窗口宽度可能是 `360dp`，必须实时响应窗口宽度。
4. **禁止无保护的 `position: 'absolute'` 底部固定元素**：所有底部操作栏与欢迎页主按钮必须叠加 `insets.bottom`，小屏/矮屏下外层必须允许滚动（`ScrollView`），绝不遮挡或裁切主按钮。
5. **禁止裸用固定高度切分屏高**（如 `height: screenHeight * 0.6`）：改用 Flexbox 弹性分配。

---

## 6. 多形态验收测试矩阵

上线前或每次改动核心布局后，在 Android Emulator / 真机上必须过完以下 5 个窗口场景：

| # | 测试形态 | 模拟尺寸 / 条件 | 验收标准 |
| :--- | :--- | :--- | :--- |
| 1 | **小屏直板机** | `360 × 780dp` | 欢迎页主按钮完整露出不与底部手势条重叠；顶栏状态文案单行省略不裁切 |
| 2 | **标准机 + 系统大字体** | `412 × 915dp`，系统字体 `130%` | 聊天正文舒适放大；顶栏、审批按钮、胶囊标签保持单行且无削底 |
| 3 | **Android 分屏小窗** | `360 × 420dp`（分屏半窗） | 抽屉保持滑出模式；输入框弹出键盘后仍可正常看到最新一条消息 |
| 4 | **折叠屏展开态** | `673 × 841dp`（Medium） | 聊天流与输入栏居中限宽 `680dp`；目标/灵感页自动变为 2 列网格 |
| 5 | **平板横屏** | `1280 × 800dp`（Expanded） | 左侧 `280dp` 抽屉自动常驻展开，右侧主对话居中渲染，无需手动点菜单 |

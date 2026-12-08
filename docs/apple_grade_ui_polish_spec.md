# Apple 级极简高级感精修规范（Liquid Glass · 纸感层次 · 灵动 MuseBall）

> **设计北极星**：克制、通透、有物理重量感与生命力。  
> **执行用途**：本规范专用于把当前已跑通的 `muse-bot-app` 从“功能可用”精修到 **Apple 旗舰级视觉与交互质感**，直接交给 Coding Agent 逐项改造。

---

## 1. 苹果级高级感的 5 条底层视觉铁律

| 维度 | 当前问题 | Apple 级精修标准（强制执行） |
| :--- | :--- | :--- |
| **背景与层次** | 灰底 + 灰气泡 + 灰输入框糊成一片 | **纯白主画布 `#FFFFFF`**（Dark `#000000`）+ Agent 气泡 **清透冷灰 `#F3F5F8`**（无描边）+ 功能卡片 **纯白 `#FFFFFF` + 0.5px 发丝描边 + 轻弥散阴影** |
| **边框克制** | `1px` 粗灰框导致“线框/表格感” | 全部改用 **`StyleSheet.hairlineWidth`（`0.5px`）+ `rgba(15, 23, 42, 0.07)`**（Dark: `rgba(255, 255, 255, 0.10)`），靠留白和微投影分层，不靠画框 |
| **色彩克制** | `tokens.ts` 残留 `#111318` 黑气泡、Emoji 杂色 | **80% 纯净留白 + 15% 低饱和中性灰 + 5% 清透 Muse 蓝（`#007AFF → #2563EB`）**；**全面禁用系统 Emoji 当 UI 图标**，统一 `lucide-react-native` (`strokeWidth={1.75}`) |
| **阴影质感** | 扁平无景深或阴影发黑 | 大半径低透明柔和漂浮影：`shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 8` |
| **排版呼吸** | Android 字体上下偏位、状态栏重叠 | Android 全局 `includeFontPadding: false`；中文正文 `15.5px / 23.5px`；数字强制 `tabular-nums`；顶部栏严格吃满 `insets.top + 8` |

---

## 2. 液态毛玻璃（Liquid Glass）顶部栏与悬浮输入框

让聊天内容真正从顶部栏与底部输入框的**背后**滑过，透出柔和的动态色彩模糊：

### 2.1 底部悬浮毛玻璃输入框（`MultiFunctionalComposer.tsx`）
1. **布局重构**：
   - 聊天列表 `LegendList` 铺满全屏，设置 `contentContainerStyle={{ paddingTop: headerHeight + 12, paddingBottom: 104 }}`。
   - 底部先铺一层不拦截点击（`pointerEvents="none"`）的羽化渐变遮罩：`LinearGradient` 从 `rgba(255,255,255,0)` → `rgba(255,255,255,0.88)`（高度 `110px`）。
   - 输入框胶囊通过 `KeyboardStickyView` 悬浮于 `bottom: Math.max(insets.bottom, 10)`，左右边距 `14px`。
2. **Android 真·实时模糊配置**：
   - 必须开启 `experimentalBlurMethod="dimezisBlurView"`（Android 12+ 原生 RenderEffect 实时模糊）：
   ```tsx
   <View style={styles.glassShadowWrap}>
     <BlurView
       intensity={62}
       tint={isDark ? 'dark' : 'light'}
       experimentalBlurMethod="dimezisBlurView"
       style={[
         styles.glassCapsule,
         {
           backgroundColor: isDark ? 'rgba(22, 25, 32, 0.74)' : 'rgba(255, 255, 255, 0.78)',
           borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.96)',
         },
       ]}>
       {/* 左 + 按钮（带 36x36 极淡圆底 rgba(15,23,42,0.05)） + 输入框 + 右 Mic & 蓝语音/发送按钮 */}
     </BlurView>
   </View>
   ```
   - `glassCapsule`：`borderRadius: 28, overflow: 'hidden', borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6`。

### 2.2 顶部毛玻璃导航栏（`MuseHeader.tsx`）
- 绝对定位悬浮于顶部（`position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20`），同样包裹在 `BlurView (intensity={55}, experimentalBlurMethod="dimezisBlurView")` 中。
- **强制修复状态栏重叠**：`paddingTop: insets.top + 8, paddingBottom: 10`，底边 `StyleSheet.hairlineWidth` 极细分割线；状态文案行不设死高度，确保两行完整不裁切。

---

## 3. 重写 `MuseBall.tsx`：打造真正会扭头、有“活人感”的灵动小球

**彻底删除第 210 行 `breath.addListener(() => setBreathScale(value))` 的高频 `setState` 性能黑洞**，全部迁移至 Reanimated UI Thread，按以下 **4 层生命感机制** 重写：

### 3.1 球体层与五官层分离（3D 假透视扭头核心）
将 `<Svg>` 拆成两层叠加的 `Reanimated.View`：
- **底层（Sphere Layer）**：球体渐变、高光、边缘反光与底部柔和地面阴影（地面阴影随球体呼吸上下反向微缩，立体感极强）。
- **顶层（Face Layer）**：双眼（支持椭圆常规眼、弯弯笑眼 `Path`、专注微眯眼），叠加在球面正中。

### 3.2 非对称“自然张望”状态机（Glance Choreography）
- 维护 4 个 SharedValue：`lookX`、`lookY`、`headTilt`、`eyeScaleY`。
- **待机态（`02`）**：每 `2.4s ~ 4.8s` 随机挑一个自然目标点（如 `{ x: -8, y: -3 }` 左上思考、`{ x: 9, y: 1 }` 右侧张望、`{ x: 0, y: 0 }` 回看用户）：
  - **眼睛层**：`translateX: withSpring(lookX, { damping: 18, stiffness: 160 })`、`translateY: withSpring(lookY)`，并叠加 **3D 球面透视压扁** `scaleX: 1 - Math.abs(lookX) * 0.008`（侧看时眼睛自然透视收窄！）；
  - **球体层**：同步微转 `rotate: withSpring(lookX * 0.65 deg)`、`translateX: withSpring(lookX * 0.25)`——**头眼联动**，瞬间像活物在扭头看世界！
- **思考/检索态（`30` / `40`）**：眼睛自动在上方 `x: -9 ↔ +9, y: -5` 平滑巡回扫视 + 头部轻歪 `-5°` + 顶部极细白色高光弧线旋转。

### 3.3 拟真物理眨眼 + 15% 概率“连眨两下”
- 每 `3s ~ 6.5s` 触发一次 `eyeScaleY` 弹簧序列：`1 → 0.06 (65ms) → 1.08 (85ms) → 1 (75ms)`；15% 概率在 `140ms` 后追加第二次眨眼（Double Blink）。

### 3.4 戳一戳互动（Squash & Stretch 果冻弹跳）
- 轻点球体触发 `Haptics.ImpactFeedbackStyle.Light` + 果冻挤压拉伸（`scaleX: 1.12, scaleY: 0.88 → 0.95, 1.06 → 1, 1`）+ 瞬间切 1.2 秒弯弯笑眼弧线（`M33 48 Q38.5 42 44 48`），让用户忍不住想戳它。

---

## 4. 本轮必修穿帮清单（验收标准）

Coding Agent 完成上述精修时，必须同步把截图里暴露的 **5 处穿帮** 一并清零：
1. **`src/theme/tokens.ts`**：将 Light 模式 `bubbleUserBg` 从 `#111318` 改为 `#007AFF`（用户气泡支持渐变 `#007AFF → #2563EB`）。
2. **`app/(onboarding)/welcome.tsx`**：把 3 条亮点卡片的 `✨ / 🛡️ / 📱` Emoji 全部替换为 `lucide-react-native` 的 `Sparkles / ShieldCheck / Smartphone` + `36×36` 柔和浅色圆角底块。
3. **Onboarding 期间静音后台报错**：`hasCompletedOnboarding === false` 时禁止触发云端同步和红色叹号错误 Toast，绝不遮挡底部主按钮。
4. **进度折叠胶囊与流式光标**：修复左上角 `🟠 ∨` 进度胶囊文字缺失（兜底显示 `正在处理…`）；流式结束后立即隐藏气泡末尾的蓝色闪烁方块光标。
5. **审批卡完成态收缩**：`status === 'approved'` 时通过 `LinearTransition.springify()` 收缩为**单行紧凑绿勾条**（高 `48px`），不再保留大号黄色审批框。

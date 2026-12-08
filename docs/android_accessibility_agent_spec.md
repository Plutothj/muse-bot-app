# Android 专属：无障碍自动化（Phone-Use）与系统级感知架构规范

> **文档定位**：本文档为 Android-Only 版本的深度扩展规范，指导 AI Coding Agent 使用 **Expo Modules API (Kotlin)** 为应用构建基于 `AccessibilityService` 的跨 App 自动化操作引擎、原生级硬安全护栏、`TYPE_ACCESSIBILITY_OVERLAY` 悬浮急停条，以及 Android 专属的 `NotificationListenerService`（通知栏全自动生活感知）。

---

## 1. Android 专属三层执行路由（Hybrid Execution Router）

即使拥有无障碍控制权，也**不要把所有任务都塞给屏幕自动化**（会霸占用户屏幕且每步耗时 1.5~3 秒）。云端 Agent 严格按以下优先级路由：

1. **Tier 1 — 官方/云端 API 连接器（优先，0.3s 无感完成）**：天气、日历、邮件、快递 API、备忘录。
2. **Tier 2 — 云端浏览器（次选，后台静默不占屏）**：网页信息检索、机票酒店比价、表单填写、生成文档/Artifact。
3. **Tier 3 — Android 无障碍引擎（独占场景兜底）**：美团/饿了么点单、微信/钉钉发消息或查记录、滴滴/高德打车、淘宝/京东领券比价、小区物业/本地生活等**无开放 API 的移动端 App**。

---

## 2. Expo 原生模块目录结构（无需放弃 Expo）

通过 `npx create-expo-module --local muse-android-agent` 创建本地原生模块，并配合 Expo Config Plugin 自动注入 `AndroidManifest.xml`，保持 Managed Workflow 可维护性：

```text
modules/muse-android-agent/
├── expo-module.config.json
├── plugin/
│   └── withMuseAndroidAgent.ts             # Config Plugin：自动注册 Service、权限与 xml 配置
├── src/
│   └── index.ts                            # TypeScript 桥接 API & EventEmitter
└── android/src/main/
    ├── res/xml/
    │   └── muse_accessibility_config.xml   # 无障碍服务配置（flagRetrieveInteractiveWindows 等）
    └── java/expo/modules/museagent/
        ├── MuseAgentModule.kt              # 暴露给 JS/TS 的 Expo Module 入口
        ├── MuseAccessibilityService.kt     # 核心无障碍服务（UI 树提取 + 手势执行 + 截图）
        ├── UiTreeCompressor.kt             # 精简 UI 树压缩器（Set-of-Mark 短索引，省 80% Token）
        ├── NativeSafetyGuard.kt            # Kotlin 硬编码安全护栏（不可被 Prompt 绕过）
        ├── FloatingControlBar.kt           # 悬浮进度条 + 一键急停（基于 TYPE_ACCESSIBILITY_OVERLAY）
        └── MuseNotificationListener.kt     # 通知栏被动感知（取件码/消费账单/打车到达）
```

---

## 3. 核心闭环设计：`Observe -> Guard -> Think -> Act`

### 3.1 感知层（Observe）：精简 UI 树 + 按需截图
- **精简 UI 树（`UiTreeCompressor.kt`）**：
  - 遍历 `rootInActiveWindow`，丢弃所有不可见或纯装饰节点，仅保留 `isClickable || isEditable || isScrollable || isCheckable || hasMeaningfulText` 的节点。
  - 为每个可交互节点分配短整数 ID（`1, 2, 3...`），输出极简结构（单屏通常仅 `400~800 tokens`）：
    ```json
    {
      "packageName": "com.sankuai.meituan",
      "screenHash": "a9f3c2",
      "nodes": [
        { "id": 1, "type": "EditText", "text": "搜索商家或商品", "bounds": [48, 120, 920, 210], "editable": true },
        { "id": 2, "type": "Button", "text": "外卖", "bounds": [60, 260, 240, 420], "clickable": true }
      ]
    }
    ```
- **按需视觉兜底**：仅当可交互节点数 `< 5`（典型特征：小程序 Canvas、游戏、纯图片按钮）或模型显式请求 `need_screenshot: true` 时，才调用 Android 11+ `AccessibilityService.takeScreenshot()`，缩放至 `720px` 宽 JPEG（quality `65`）上传云端多模态模型。

### 3.2 原生执行层（Act）：原子动作集合
暴露给云端 Agent（经 WebSocket `DeviceToolCall` 路由）的原子指令：

```ts
// modules/muse-android-agent/src/index.ts
export type AndroidPhoneAction =
  | { action: 'open_app'; packageName: string }
  | { action: 'click_node'; nodeId: number }
  | { action: 'tap'; x: number; y: number }
  | { action: 'type_text'; nodeId: number; text: string; clearFirst?: boolean }
  | { action: 'swipe'; startX: number; startY: number; endX: number; endY: number; durationMs?: number }
  | { action: 'global'; key: 'BACK' | 'HOME' | 'RECENTS' }
  | { action: 'wait'; durationMs: number }
  | { action: 'request_human_takeover'; reason: string }
  | { action: 'done'; summary: string };
```

- **动作执行后防抖**：每次执行完点击/滑动后，等待 `600ms~1200ms`（监听 `TYPE_WINDOW_CONTENT_CHANGED` 静默超过 `350ms`）再抓取下一帧 UI 树，避免页面还在转场就误判。

### 3.3 顶部悬浮控制条与一键急停（`FloatingControlBar.kt`）
- **关键工程技巧**：使用 `WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY` 挂载悬浮条——**无障碍服务自带此权限，无需引导用户再开一层“显示在其他应用上层”权限**。
- **UI 形态**：屏幕顶部居中小巧胶囊（高度 `40dp`，毛玻璃深色底），显示：`[呼吸绿点] Muse 正在操作 美团 · 3/8 步` + 红色 **`急停`** 按钮。
- **防死循环与防失控**：
  - 单任务默认最大步数 `15` 步，超限自动停止。
  - 连续 2 步 `screenHash` 完全相同（点不动/卡弹窗），自动暂停并弹出提示交还用户。
  - 点击悬浮条 **`急停`** 或按下音量减键，立即清空动作队列并撤销当前会话执行权。

---

## 4. Kotlin 原生层“硬安全护栏”（`NativeSafetyGuard.kt`）

> **铁律**：手机上直接登录着微信、支付宝与网银，**绝不能只靠大模型 Prompt 自觉**。所有高危操作必须在 Kotlin 原生层执行**确定性拦截**，模型无法绕过。

1. **包名黑名单（绝对禁止自动点击）**：
   - 系统关键页：`com.android.settings`（防止被诱导修改系统或卸载软件）、`com.android.packageinstaller`。
   - 金融与密码类：主流银行 App、密码管理器、生物识别/系统支付密码弹窗（检测到 `isPassword == true` 的输入框立即中止）。
2. **高危动作关键词硬拦截（拦截并转交用户亲手确认）**：
   - 在 `click_node` / `tap` 执行前，原生层提取目标节点及其父容器的 `text` 与 `contentDescription`，命中以下正则立即阻断：
     `/(确认支付|立即付款|免密支付|转账|发红包|确认下单|提交订单|发送|发布|删除|注销|卸载|清空|授权登录)/`
   - 拦截后的体验：悬浮条瞬间变琥珀色，高亮框出该按钮，提示 **“已为你准备好最后一步，请亲自点击「确认下单」”**，用户点完后自动恢复或结束任务。

---

## 5. Android 专属贾维斯增强：`NotificationListenerService`（通知栏全自动感知）

既然只做 Android，建议同步实现 `MuseNotificationListener.kt`（需用户开启「通知使用权」）。这是 Android 上最强的**零 OAuth 生活感知源**：

| 来源 App / 通知 | 本地正则提取（端侧过滤隐私后上报） | 自动触发的贾维斯能力 |
| :--- | :--- | :--- |
| **微信支付 / 支付宝 / 银行通知** | 商户名、金额、时间（**绝不上传余额与卡号**） | 结合当前位置自动归类记账，实时更新 `12 月开支追踪器` Artifact |
| **菜鸟 / 丰巢 / 顺丰 / 短信通知** | 快递公司、取件码、驿站名称 | 自动存入待取列表；当手机进入「家 500m 围栏」时触发顺路取件提醒 |
| **滴滴 / 高德打车通知** | 车牌号、车型、预计到达时间 | 同步到锁屏/对话卡片，上车后自动记录行程 |
| **一次性验证码短信 / 邮件** | 命中 `验证码 / OTP / 登录码` | **原生层直接丢弃，严禁上报云端模型**（防止安全风险） |

---

## 6. Android 后台保活与国产 ROM 适配要点

1. **前台服务保活（Foreground Service）**：启动一个低打扰常驻通知（`IMPORTANCE_LOW`，“Muse 后台感知运行中”），防止小米/华为/OPPO/vivo 后台杀进程导致围栏与通知监听失效。
2. **引导页一键直达设置**：在 `/settings/android-permissions` 做好 4 步可视化检查清单，每项提供“去开启”直达系统对应设置页的 Intent：
   - [ ] 无障碍服务（`Settings.ACTION_ACCESSIBILITY_SETTINGS`）— 用于跨 App 自动化
   - [ ] 通知使用权（`Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS`）— 用于自动取件码与记账
   - [ ] 忽略电池优化（`Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`）— 防止后台被杀
   - [ ] 后台位置权限（`ACCESS_BACKGROUND_LOCATION`）— 用于家/公司/超市围栏

---

## 7. 给 Coding Agent 的分步实现路线

1. **Step 1**：运行 `npx create-expo-module --local muse-android-agent`，编写 Config Plugin (`withMuseAndroidAgent.ts`) 自动注入 Manifest 与 `muse_accessibility_config.xml`，确保 `npx expo prebuild --platform android` 零报错。
2. **Step 2**：实现 `MuseAccessibilityService.kt` + `UiTreeCompressor.kt` + `FloatingControlBar.kt`，在 App 设置页加一个「测试读取当前 UI 树」按钮验证抓取与悬浮条急停。
3. **Step 3**：实现 `NativeSafetyGuard.kt`（包名黑名单 + 高危支付/发送关键词硬拦截），编写单元测试确保含“确认支付”节点 100% 被阻断。
4. **Step 4**：打通 WebSocket `DeviceToolCall` <-> `MuseAccessibilityService` 循环（`Observe -> Think -> Act`），先跑通 1 个端到端高频场景（如“帮我在美团打开常点的咖啡店并加购美式，停在结算页等我点付款”）。
5. **Step 5**：接入 `MuseNotificationListener.kt`（过滤验证码，抽取取件码与消费账单），与 `ContextEngine` 合并上报。

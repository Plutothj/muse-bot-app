# Jarvis 级个人助理：端云联通、全维感知与主动触发架构规范

> **文档定位**：本文档为 `MUSE_APP_DESIGN_AND_INTERACTION_SPEC.md` 的核心补充规范，专用于指导 AI Coding Agent 实现 **Expo React Native 客户端 ↔ 云端 Agent** 的双向联通、端侧多维状态感知、外部生活服务融合（天气/邮箱/物流/消费/社交）以及“贾维斯式”低打扰主动服务引擎。  
> **核心工程原则**：**边缘过滤（Edge Filtering）+ 状态跃迁上报（State-Transition Driven）+ 渐进式授权（Progressive Consent）**。绝不在后台高频轮询原始传感器，确保全天后台运行耗电控制在 2%~4% 以内，同时符合 App Store / Google Play 后台权限审核规范。

---

## 1. 端云协同总架构（Device-Edge-Cloud）

要让个人助理从“你问它答”进化到“贾维斯式主动感知与行动”，端与云必须形成**三层闭环**：

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                    1. 端侧感知与边缘状态机 (Expo App)                      │
│  [位置/围栏/跨城] [运动/步数/睡眠/HRV] [电量/网络/蓝牙/NFC] [本地日历]     │
│  [截屏/剪贴板/系统分享扩展] [停车状态跃迁] [锁屏组件/灵动岛/ActionButton]   │
│                               │                                           │
│                      边缘降噪 & 状态跃迁判定                               │
│              (仅在状态变化时产生语义事件，不传原始高频噪声)                 │
└───────────────────────────────┬────────────────────────▲──────────────────┘
                                │ 上行：ContextEvent     │ 下行：
                                │ & LiveContextSnapshot  │ 1) 流式回复 / 主动消息
                                │ (REST/WS + 离线队列)   │ 2) Push / Silent Push / 灵动岛更新
                                │                        │ 3) 端侧工具反向调用
                                ▼                        │    (Device Tool Call)
┌────────────────────────────────────────────────────────┴──────────────────┐
│                     2. 云端 Agent 大脑与主动决策引擎                        │
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌───────────────────┐  │
│  │  Live Context Store │  │  Long-Term Memory   │  │ Goals & Relations │  │
│  │ (位置/运动/精力/设备)│  │ (MEMORY/USER/SOUL)  │  │ (目标/清单/人脉)   │  │
│  └──────────┬──────────┘  └──────────┬──────────┘  └─────────┬─────────┘  │
│             └────────────────────────┼───────────────────────┘            │
│                                      ▼                                    │
│                 [ 交叉推理 + 主动打扰门控 (Silence Gate) ]                 │
│       决定：静默更新记忆 / 写入 Feed / 灵动岛进度 / 普通推送 / HITL 审批卡  │
└──────────────────────────▲────────────────────────────────────────────────┘
                           │ Webhook / OAuth / 定时拉取
┌──────────────────────────┴────────────────────────────────────────────────┐
│                   3. 云端外部生活连接器 (Cloud Connectors)                  │
│   [天气/预警 API]  [邮箱 Gmail/IMAP]  [快递/物流追踪]  [银行账单/票据/出行] │
└───────────────────────────────────────────────────────────────────────────┘
```

### 为什么必须做“端云分工”？
- **端侧只做“离人最近的事”**：地理围栏、运动/睡眠协处理器读取、手机电量/网络/蓝牙耳机/NFC、截屏与系统分享入口、本地日历、灵动岛进度展示、语音播报与离线缓存。
- **云端做“重计算与长驻监控”**：天气聚合、邮箱实时监听、快递物流 Webhook 跟踪、账单/票据归类、网页浏览与跨应用编排、长期目标与人际关系记忆反思。

---

## 2. 全维感知信号矩阵（Jarvis Context Matrix）

### 2.1 端侧采集信号（Device-Side Sensing）

| 感知维度 | 采集方式与 Expo 依赖 | 触发策略（省电与防噪关键） | 语义化输出示例 |
| :--- | :--- | :--- | :--- |
| **位置、围栏与跨城变化** | `expo-location` + `expo-task-manager` | **严禁后台持续高精度 GPS**；采用系统级 **Geofencing（家/公司/健身房/常去超市）** + `SignificantLocationChange`（移动 >300m 唤醒，支持识别跨城落地） | `placeTag: "supermarket"`, `cityChanged: "Beijing -> Shanghai"` |
| **运动状态、步数与停车识别** | **核心避坑**：后台不用原始 `Accelerometer`；优先用系统运动协处理器：<br>• iOS: `CoreMotion` + `@kingstinct/react-native-healthkit`<br>• Android: `ActivityRecognition` + `react-native-health-connect`<br>• 前台实时步数: `expo-sensors` (`Pedometer`) | 监听系统活动跃迁（`stationary`/`walking`/`running`/`automotive`/`cycling`）；检测到 `automotive -> walking` 且位于非家/非公司地点时，自动触发**停车位坐标记录** | `activity: "running"`, `todaySteps: 6420`, `parkingDetected: true` |
| **精力、睡眠与久坐节律** | HealthKit / Health Connect（睡眠时长、静息心率、HRV）+ 持续静止计时 | 早晨首次亮屏同步昨晚睡眠与恢复指标；工作日白天在公司连续 `stationary >= 90min` 触发久坐事件；深夜高频亮屏触发熬夜关怀 | `lastNightSleepHours: 5.1`, `sedentaryMinutes: 95`, `lateNightActive: true` |
| **截屏、剪贴板与系统分享流** | 系统 Share Extension（`expo-share-intent`）+ `expo-clipboard` + `expo-media-library`（可选授权特定相册/截屏） | **严禁后台静默偷读剪贴板**；仅在 App 切到前台时轻检匹配正则（快递单号/航班号/链接）并在输入框上方弹出可选胶囊；截屏/照片通过系统分享一键投喂 | `sharedImage: "restaurant_screenshot"`, `clipboardMatch: "flight_CA1832"` |
| **手机状态、网络与外设** | `expo-battery` + `expo-network` + `expo-device` + 蓝牙音频路由检测 | 监听电量跨阈值（<18%、开始充电）、Wi-Fi/5G 切换、连上蓝牙耳机/CarPlay（自动判定适合语音播报） | `battery: 0.14`, `isCharging: false`, `audioOutput: "headphones"` |
| **物理外设与无屏入口** | `react-native-nfc-manager` + iOS Live Activities（灵动岛）+ 锁屏小组件 / Action Button（`@bacons/apple-targets`） | 床头/办公桌 NFC 一碰触发预设场景流（如“晚安模式”）；锁屏/侧边键一键触发语音速记；后台长任务实时更新灵动岛进度 | `nfcTag: "bedside_night_routine"`, `quickVoiceCapture: "..."` |
| **本地日历与专注态** | `expo-calendar` | 每日定时 + 日历变更监听，提取未来 24 小时日程摘要与会议状态 | `isInMeetingNow: false`, `nextEvent: { title: "产品评审", inMinutes: 15 }` |

### 2.2 云端采集信号（Cloud-Side Connectors）

| 感知维度 | 接入方式 | 关键处理逻辑 |
| :--- | :--- | :--- |
| **天气与极端预警** | 云端天气 API（Open-Meteo / 和风天气 / Apple WeatherKit） | 根据端侧城市/区级坐标每 2 小时缓存刷新；检测到**未来 2 小时降水、降温 >6°C、极端预警**时触发主动事件 |
| **邮箱（Email）** | Gmail API (`users.watch` Pub/Sub) 或 IMAP IDLE | 实时过滤一次性验证码与密码重置链接（安全红线）；抽取**机票/酒店确认单、账单到期、快递单号、重要人来信、截止日期** |
| **快递与物流（Logistics）** | 17TRACK / 快递100 / AfterShip API + 邮箱/剪贴板/截图自动识别单号 | 订阅物流状态变更 Webhook（`in_transit` -> `out_for_delivery` -> `delivered_to_locker` -> `exception`），结合家附近围栏触发取件提醒 |
| **消费票据与报销归类** | 银行/支付邮件通知 + 消费发生时的位置快照 + 拍照收据 OCR | 自动关联“金额 + 商户 + 当时所在城市/围栏”，离开后轻声询问归类（个人饮食 / 差旅报销），月底自动汇总为 Excel Artifact 存入 Library |
| **长期目标与人情社交雷达** | 复用 Muse 的 `Goals` 表、`MEMORY.md` 与联系人记忆图谱 | 绑定实时状态与长期目标（如跑步更新半马进度）；追踪家人/朋友/客户生日、喜好、所在城市与“上次联系时间”，提前准备礼物或约饭建议 |

---

## 3. 端云通信协议与数据结构（TypeScript Spec）

### 3.1 端侧上下文快照（`LiveContextSnapshot`）

云端维护每个用户最新的一份 `LiveContextSnapshot`，每次 Agent 推理或主动决策时，自动将其压缩为简短的 `<user_live_context>` 注入 System Prompt：

```ts
// src/types/context.ts

export type ActivityType =
  | 'stationary'
  | 'walking'
  | 'running'
  | 'cycling'
  | 'automotive'
  | 'unknown';

export type PlaceSemanticTag =
  | 'home'
  | 'office'
  | 'gym'
  | 'supermarket'
  | 'transit'
  | 'custom'
  | 'unknown';

export interface LiveContextSnapshot {
  updatedAt: string;                  // ISO 8601
  timezone: string;                   // e.g., "Asia/Shanghai" | "America/Chicago"

  location?: {
    precision: 'off' | 'city' | 'exact';
    city?: string;
    district?: string;
    lat?: number;                     // precision === 'city' 时做 2km 模糊化处理
    lng?: number;
    placeTag: PlaceSemanticTag;
    placeName?: string;               // 用户自定义围栏名，如 "家" / "山姆会员店"
    isMoving: boolean;
  };

  motion?: {
    currentActivity: ActivityType;
    activityConfidence: 'low' | 'medium' | 'high';
    activityStartedAt?: string;
    todaySteps: number;
    activeCaloriesKcal?: number;
    sedentaryMinutes?: number;        // 连续久坐分钟数
  };

  health?: {
    lastNightSleepHours?: number;
    restingHeartRate?: number;
    hrvMs?: number;
    readinessLevel?: 'low' | 'normal' | 'high';
  };

  parkingPin?: {
    lat: number;
    lng: number;
    savedAt: string;
    note?: string;                    // e.g., "B2 层 C 区 042"
    photoUri?: string;
  };

  device: {
    batteryLevel: number;             // 0.0 - 1.0
    isCharging: boolean;
    lowPowerMode: boolean;
    networkType: 'wifi' | 'cellular' | 'offline';
    appState: 'active' | 'background' | 'inactive';
    audioOutput: 'speaker' | 'headphones' | 'carplay' | 'unknown';
  };

  calendarHint?: {
    isInMeetingNow: boolean;
    nextEventTitle?: string;
    nextEventStartAt?: string;
  };
}
```

### 3.2 端 -> 云：状态跃迁事件协议（`POST /v1/context/events`）

端侧**不传原始传感器流**，只发送语义化跃迁事件；支持离线缓存于 `MMKV`，恢复网络后批量幂等上报：

```ts
export type ContextEventType =
  | 'geofence.enter'                  // 进入家/公司/超市/健身房围栏
  | 'geofence.exit'                   // 离开围栏
  | 'location.significant_move'       // 显著位移 (>300m)
  | 'location.city_changed'           // 跨城出差/旅行落地
  | 'activity.started'                // 开始跑步/驾车/步行
  | 'activity.ended'                  // 运动结束（附时长、步数）
  | 'parking.detected'                // 驾车转步行，自动记录停车点
  | 'health.sleep_synced'             // 早晨同步昨晚睡眠/HRV
  | 'health.sedentary_alert'          // 连续久坐超阈值
  | 'device.battery_low'
  | 'device.charging_started'
  | 'device.network_restored'
  | 'device.audio_route_changed'      // 连上蓝牙耳机 / CarPlay
  | 'input.screenshot_shared'         // 通过系统分享/截屏投喂图片
  | 'input.clipboard_detected'        // 用户点击剪贴板识别胶囊（单号/航班/链接）
  | 'nfc.tag_scanned'                 // 触碰床头/办公桌 NFC 标签
  | 'heartbeat.periodic';             // 低频兜底心跳（每 30~60 分钟且有变化时）

export interface ContextEventEnvelope {
  eventId: string;                    // UUID，服务端幂等去重
  type: ContextEventType;
  occurredAt: string;
  payload: Record<string, unknown>;
  snapshotDelta: Partial<LiveContextSnapshot>;
}
```

### 3.3 云 -> 端：双向实时通道与反向端侧工具调用（Device Tool Call）

云端 Agent 在获得授权后，通过 **WebSocket（前台）** 或 **Silent Push（后台唤醒）** 反向调用手机端能力：

```ts
export type DeviceToolName =
  | 'device.get_precise_location'     // 临时请求一次精确位置（如“找附近咖啡馆”）
  | 'device.read_health_summary'      // 拉取今日步数/运动/睡眠摘要
  | 'device.schedule_local_reminder'  // 写入系统级本地准时闹钟/提醒
  | 'device.open_deep_link'           // 拉起导航、打车、支付或地图 App
  | 'device.speak_briefing'           // 戴耳机时直接语音播报简报
  | 'device.update_live_activity'     // 更新 iOS 灵动岛 / Android 常驻任务进度条
  | 'device.save_parking_pin'         // 持久化停车坐标与车位照片
  | 'device.create_shopping_checklist'; // 弹出可勾选的超市顺路采购清单卡片

export interface DeviceToolCallRequest {
  callId: string;
  tool: DeviceToolName;
  args: Record<string, unknown>;
  requiresUserConfirm: boolean;       // 敏感操作直接渲染为 Chat 中的 HITL 审批卡
  expiresAt: string;
}
```

---

## 4. “贾维斯”主动决策引擎与防打扰门控（Proactive Engine）

高频推送会让个人助理迅速变得令人厌烦。云端必须经过 **3 级门控（Silence Gate）** 才能决定是否主动触达用户：

1. **状态拦截层（Context Gate）**：
   - 用户处于 `isInMeetingNow === true`、`activity === 'automotive'`（驾车中）或免打扰时段（Quiet Hours）时，除非紧急度为 `CRITICAL`（如航班取消、截止前 2 小时），否则一律降级为静默写入 `Feed` 或延迟到状态结束后触发。
2. **价值与去重评分（Value & Cooldown Gate）**：
   - 同一类提醒设置冷却时间（如“降雨带伞”每天最多 1 次；“快递取件”只在进入家附近围栏时触发 1 次；“久坐提醒”每 2 小时最多 1 次）。
3. **分级触达动作（Delivery Tier）**：
   - `Tier 0（静默）`：只更新 `MEMORY.md`、`Goals` 进度或保存停车位，不发通知。
   - `Tier 1（弱触达）`：生成一条 `Feed` 简报或 `Ideas` 建议卡，或仅在打开 App 时于输入框上方展示胶囊。
   - `Tier 2（标准推送 / 灵动岛）`：向主对话插入带 `✨ 主动提醒` 标记的气泡 + 系统 Push 通知，或实时更新灵动岛进度。
   - `Tier 3（强交互 / 语音）`：涉及待审批操作时推送带「批准 / 拒绝」Action 的交互通知；若用户戴着耳机且允许播报，则直接语音轻声播报。

### 13 大核心多信号交叉场景表（供 Agent 编写规则引擎与 Mock）

| 场景分类 | 场景名称 | 触发信号组合（端 + 云） | 云端 Agent 决策与动作 |
| :--- | :--- | :--- | :--- |
| **出行与天气** | **出门带伞提醒** | `geofence.exit(home)` + 未来 2 小时降雨概率 > 60% | 立即发 Tier 2 推送：“刚出门，预计 1 小时后有中雨，记得带伞。” |
| **出行与天气** | **出行低电量预警** | `battery < 18% && !isCharging` + 2 小时内有外出/航班日程 | 推送充电提醒，并自动把机票/酒店地址生成离线 Artifact 缓存 |
| **出行与天气** | **自动记停车位** | `automotive -> walking` 且在陌生位置停留 > 2 分钟 | 静默存下 GPS 坐标，轻推送：“已记住停车点，要顺手拍张车位号吗？” |
| **出行与天气** | **跨城出差雷达** | `location.city_changed`（如落地上海）+ 记忆中有该城联系人/酒店 | 推送：“刚到上海，之前提过的老王就在附近，要草拟消息约晚饭吗？明早会场车程 35 分钟。” |
| **本地生活** | **顺路取快递** | `geofence.enter(home_500m)` + 云端物流 `delivered_to_locker` | 推送取件码卡片：“快到家了，驿站有 2 个快递待取（取件码 `4-2-108`）。” |
| **本地生活** | **超市顺路清单** | `geofence.enter(supermarket)` + 记忆中有未买日常品 | 弹出可勾选采购清单：“路过超市，你之前提过家里快没咖啡豆和垃圾袋了。” |
| **隐形入口** | **截屏/分享意图拆解** | `input.screenshot_shared`（餐厅/海报/商品/收据） | 自动识别内容：餐厅加入清单并查订位、海报写日历、商品盯降价、收据入报销库 |
| **隐形入口** | **剪贴板轻量胶囊** | App 切前台 + `clipboard` 匹配单号/航班号/会议链接 | 不自动打扰，仅在输入框上方浮出胶囊：“识别到航班 CA1832，要开始盯动态吗？” |
| **健康与精力** | **跑步与目标联动** | `activity.ended(running, >=15min)` + 存在运动长期目标 | 自动更新 `Goals` 打卡进度；戴耳机时语音鼓励；生成配速复盘与补水建议 |
| **健康与精力** | **睡眠债动态调计划** | `health.sleep_synced(<5.5h)` 或 HRV 偏低 + 今日有高强度训练 | 早晨在 Ideas/Chat 建议将 10km 配速跑降级为轻松散步，并提醒调整高脑力日程 |
| **健康与精力** | **久坐与熬夜关怀** | 公司围栏连续 `stationary >= 90min`；或凌晨 1 点亮屏且明早有早会 | 温和提醒起身喝水（附距下一场会倒计时）；或用设定好的幽默语气提醒早睡 |
| **无屏与外设** | **通勤语音简报 & NFC 晚安流** | 早晨连上蓝牙耳机/CarPlay；或睡前轻触床头 NFC / 21 点后到家充电 | 通勤时询问是否直接语音播报今日日程与邮件；晚安流自动核对闹钟并生成明日 Feed 简报 |
| **财务与社交** | **消费归类 & 人情维护雷达** | 支付邮件 + 离开餐厅/出差围栏；或记忆中好友生日/纪念日前 3 天 | 顺手询问“刚才那笔 ¥268 归为差旅报销还是日常餐饮？”；提前 3 天在 Ideas 准备好礼物清单与问候草稿 |

---

## 5. Expo 新增依赖与原生能力配置

在第一份文档的依赖基础上，补充以下端侧感知、分享与外设库（**注意：因涉及后台地理围栏、健康数据、Share Extension 与灵动岛，必须使用 `expo-dev-client` 构建 Development Build，无法在 Expo Go 中完整运行**）：

```bash
# Expo 官方端侧感知、剪贴板、媒体与推送
npx expo install expo-location expo-task-manager expo-background-fetch \
  expo-battery expo-network expo-sensors expo-calendar expo-notifications \
  expo-device expo-clipboard expo-media-library

# 原生健康/运动识别、系统分享扩展与 NFC
npm install @kingstinct/react-native-healthkit react-native-health-connect \
  expo-share-intent react-native-nfc-manager

# iOS 灵动岛 (Live Activities) / 锁屏小组件 / Action Button (通过 Expo Config Plugin 管理原生 SwiftUI Target)
npm install -D @bacons/apple-targets
```

### 权限渐进式申请原则（防 App Store / Google Play 拒审）
- **冷启动零权限弹窗**：首次打开 App 不弹任何位置/健康/相册/通知弹窗。
- **场景化解释卡片（Pre-Permission Primer）**：用户开启某项具体能力（如“出门降雨与顺路取件”“自动记停车位”）时，先用产品内卡片说明用途与省电机制，点击确认后再调用系统权限弹窗。
- **剪贴板与相册隐私红线**：绝不静默上传剪贴板或全量相册；剪贴板仅本地正则匹配后由用户点胶囊确认，相册优先通过系统 Share Sheet 主动投喂或仅限用户选定的单张/特定相册。
- **隐私总控与隐身模式**：在 `/settings/sensing` 页面提供每个感知维度的独立开关（位置精度：`关闭 / 仅城市 / 精确围栏`；运动与睡眠；设备与外设；邮件；物流；消费）以及顶部一键 **「隐身模式（暂停所有传感器上报）」**。

---

## 6. 给 Coding Agent 的端侧实现路线（含 MVP 优先级）

> **MVP 最快出彩组合建议**：优先打通 **系统分享/截屏入口 + 地理围栏（家/公司/超市） + 锁屏一键语音 + 灵动岛实时进度**，这 4 项零额外硬件成本且每天高频触发，第一天就能建立“贾维斯”体感。

1. **Phase A — 感知抽象层与本地模拟器（立即可跑）**
   - 创建 `src/services/context/ContextEngine.ts` 与 `src/store/useContextStore.ts`（MMKV 持久化 `LiveContextSnapshot` 与离线 `ContextEventEnvelope[]` 队列）。
   - 在 `/settings` 内置 **「Jarvis 传感器调试面板（Dev Simulator）」**，提供一键模拟按钮：
     - `模拟离家（降雨）` / `模拟到家（有快递）` / `模拟进入超市围栏` / `模拟跨城落地上海`
     - `模拟开始/结束跑步` / `模拟驾车转步行（自动记停车位）` / `模拟昨晚仅睡 5 小时`
     - `模拟电量降至 12%` / `模拟截屏分享餐厅` / `模拟床头 NFC 晚安流程`
   - 无需真机出门即可完整验证端云联动、3 级防打扰门控与主动气泡触达。
2. **Phase B — 接入真实 Expo 基础传感器与隐形入口**
   - 注册 `expo-task-manager` 后台地理围栏任务（支持用户在设置页添加家、公司、常去超市围栏）。
   - 接入 `expo-battery`、`expo-network`、`expo-calendar`、`Pedometer`、`expo-clipboard`（前台胶囊检测）与 `expo-share-intent`（系统分享图片/链接直达 Chat）。
3. **Phase C — 端云同步、推送唤醒、灵动岛与反向工具调用**
   - 实现 `POST /v1/context/events` 批量上报 + MMKV 离线合并重试队列。
   - 接入 `expo-notifications`（含可交互审批通知分类 `APPROVAL_CATEGORY`，支持锁屏直接点「批准 / 拒绝」）。
   - 实现 WebSocket 下行 `DeviceToolCallRequest` 分发器，并接入 iOS Live Activity（灵动岛显示后台任务步骤）。
4. **Phase D — 原生健康/睡眠/NFC 与云端连接器联调**
   - 接入 HealthKit（iOS）与 Health Connect（Android）读取步数、跑步/锻炼、睡眠时长与 HRV。
   - 接入 `react-native-nfc-manager`（NFC 场景绑定）与锁屏一键语音入口。
   - 联调云端天气、邮箱 Webhook、物流追踪与账单归类服务，跑通上述 13 大多信号交叉主动场景。

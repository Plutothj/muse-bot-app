# Muse App（Android 版）— 本机健康与运动数据采集工程规范

> **文档定位**：定义 Muse Android 客户端获取健康与运动数据的统一端侧架构，兼顾 **国行三星（One UI）原生 Health Connect 满血体验** 与 **其他国产安卓机零依赖硬件兜底**，并打通至 `muse-bot` 的 `LiveContextSnapshot` 上下文引擎。
> **关联基线**：严格遵循 `FINAL_ARCHITECTURE_LOCK_IN.md` 与 `MEMORY_ARCHITECTURE_SPEC.md`（Android Only / 纯 Kotlin Expo Module / 零 C++ CMake 负担 / 隐私最小化与 KV-Cache 友好注入）。

---

## 1. 架构总览：三层降级采集模型

Android 生态没有苹果单一的 HealthKit，且国内各厂商私有健康 SDK 基本要求企业主体审核。Muse 采用 **“硬件保底 + 系统标准增强 + 通知/识图兜底”** 的三层无感降级架构，**不接入任何厂商私有商业 SDK**：

| 层级 | 数据来源 | 支持机型 | 可采集指标 | 实时性 |
| :--- | :--- | :--- | :--- | :--- |
| **L1 硬件兜底（必选）** | Android 原生硬件传感器 `Sensor.TYPE_STEP_COUNTER` | **100% 安卓手机通用**（不依赖 GMS/梯子） | 实时今日步数、估算步行距离、活跃/久坐时段 | **0 延迟实时** |
| **L2 系统标准中枢（主力增强）** | Android 14+ 系统内置 **Health Connect（健康连接）**（`androidx.health.connect:connect-client`） | **国行三星 One UI（已实测支持）**、Pixel 及所有保留 AOSP Health Connect 模块的机型 | 睡眠总时长与分期、静息/平均心率、血氧（SpO2）、锻炼记录（跑步/骑行/力量等）、体重/体脂、Health Connect 聚合步数 | 随手环/三星健康同步（约 15–60 分钟） |
| **L3 零审核补全（兜底）** | Muse 已有 `NotificationListenerService` + 截图分享 | 任何无 Health Connect 的国产 ROM（华为/小米等） | 解析健康 App 推送的运动总结通知或用户随手分享的睡眠/跑步截图 | 触发式 |

> **双轨互补定案（针对国行三星）**：三星健康向 Health Connect 同步步数偶尔存在延迟，因此 **“实时今日步数”默认以 L1 硬件计步器与 Health Connect 两者取较大值（`Math.max`）**；**睡眠、心率、血氧、锻炼记录**全部直读 L2 Health Connect。

---

## 2. 原生模块设计：`modules/muse-health`（纯 Kotlin Expo Module）

为避免引入第三方 C++ 原生库加重 Windows CMake 260 字符路径负担，健康模块直接在 `modules/muse-health/` 下以 **纯 Kotlin Expo Module** 实现。

### 2.1 Gradle 依赖（`modules/muse-health/android/build.gradle`）
```gradle
dependencies {
  implementation("androidx.health.connect:connect-client:1.1.0")
}
```
> 兼容当前项目的 `compileSdk = 36` 与 `AGP 9.2.1`，零 C++ 代码，秒级编译。

### 2.2 `AndroidManifest.xml` 与 Config Plugin 必需配置
在 Expo Config Plugin（`plugins/withMuseHealth.js`）中自动注入以下权限与 Android 14+ 强制声明的隐私说明入口：

```xml
<!-- L1 硬件计步权限 -->
<uses-permission android:name="android.permission.ACTIVITY_RECOGNITION" />

<!-- L2 Health Connect 只读权限（最小化申请，绝不申请无关写入权限） -->
<uses-permission android:name="android.permission.health.READ_STEPS" />
<uses-permission android:name="android.permission.health.READ_SLEEP" />
<uses-permission android:name="android.permission.health.READ_HEART_RATE" />
<uses-permission android:name="android.permission.health.READ_OXYGEN_SATURATION" />
<uses-permission android:name="android.permission.health.READ_EXERCISE" />
<uses-permission android:name="android.permission.health.READ_TOTAL_CALORIES_BURNED" />
<!-- 可选：后台静默读取（用于早安简报生成前拉取昨晚睡眠） -->
<uses-permission android:name="android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND" />

<!-- 声明查询 Health Connect 系统服务包可见性 -->
<queries>
  <package android:name="com.google.android.apps.healthdata" />
</queries>
```

**Android 14+ 必配隐私入口（缺一不可，否则系统会直接拒绝弹出授权页）**：
```xml
<!-- 挂载在 MainActivity 上的别名，响应 Health Connect 隐私政策说明跳转 -->
<activity-alias
  android:name="ViewPermissionUsageActivity"
  android:exported="true"
  android:targetActivity=".MainActivity"
  android:permission="android.permission.START_VIEW_PERMISSION_USAGE">
  <intent-filter>
    <action android:name="android.intent.action.VIEW_PERMISSION_USAGE" />
    <category android:name="android.intent.category.HEALTH_PERMISSIONS" />
  </intent-filter>
</activity-alias>
```
同时在 `MainActivity` 增加 `androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE` 的 `intent-filter`，当用户点击隐私链接时路由到 App 内的 `/settings/health-privacy` 说明页。

### 2.3 Expo Module 导出接口（TS ↔ Kotlin）

```ts
export type HealthConnectAvailability =
  | 'available'                 // 系统已就绪，可直接读写
  | 'provider_update_required'  // 需要更新系统组件
  | 'unavailable';              // 机型无 Health Connect，静默降级至 L1

export interface DailyHealthSummary {
  date: string;                 // 'YYYY-MM-DD'
  source: 'health_connect+sensor' | 'sensor_only';
  steps: {
    total: number;              // max(hardwareSteps, healthConnectSteps)
    hardwareSteps: number;
    healthConnectSteps: number;
  };
  sleep?: {
    totalMinutes: number;
    deepMinutes?: number;
    remMinutes?: number;
    bedTimeIso?: string;
    wakeTimeIso?: string;
  };
  heartRate?: {
    restingBpm?: number;
    avgBpm?: number;
    maxBpm?: number;
  };
  spo2AvgPercent?: number;
  activeCaloriesKcal?: number;
  workouts: Array<{
    type: string;               // 'running' | 'walking' | 'cycling' | 'strength' | ...
    title?: string;
    durationMinutes: number;
    startTimeIso: string;
    caloriesKcal?: number;
  }>;
  syncedAt: number;
}
```

Kotlin 模块对外暴露 4 个异步方法：
1. `getHealthAvailability(): Promise<HealthConnectAvailability>` — 封装 `HealthConnectClient.getSdkStatus(context)`，非支持机型直接返回 `'unavailable'`，绝不抛崩溃异常。
2. `requestPermissions(): Promise<{ hardwareSteps: boolean; healthConnectGranted: string[] }>` — 依次申请 `ACTIVITY_RECOGNITION` 与 Health Connect 授权弹窗。
3. `getTodayHardwareSteps(): Promise<number>` — 返回经过跨日/重启校正后的精准今日硬件步数。
4. `getDailyHealthSummary(dateIso?: string): Promise<DailyHealthSummary>` — 聚合指定日期（默认今天 + 昨夜入睡至今日醒来的睡眠窗口）的完整结构化健康快照。

---

## 3. L1 硬件计步防重启归零算法（工程防坑必读）

Android `Sensor.TYPE_STEP_COUNTER` 返回的是**“自上次手机开机以来的累计步数”**，有两个经典坑：① 跨午夜 0 点不会自动归零；② 手机重启后计数器会突然归零导致差值变负数。

在 Kotlin 端持久化 3 个字段到 `SharedPreferences("muse_step_state")` 即可 100% 解决：
- `currentDate`: 当前记录日期（`YYYY-MM-DD`）
- `lastRawCounter`: 上一次读到的传感器原始值（`Float`）
- `todayAccumulated`: 今日已累计步数（`Int`）

**每次读取新传感器值 `raw` 时的状态更新逻辑**：
```kotlin
val today = LocalDate.now().toString()
if (savedDate != today) {
  // 跨自然日：重置今日累计，并将当前 raw 设为新锚点
  todayAccumulated = 0
  savedDate = today
} else {
  val delta = if (raw >= lastRawCounter) {
    (raw - lastRawCounter).toInt()
  } else {
    // raw < lastRawCounter 说明手机重启过，raw 本身即重启后新增步数
    raw.toInt()
  }
  todayAccumulated += delta.coerceAtLeast(0)
}
lastRawCounter = raw
```
> **极低功耗策略**：严禁 24 小时注册高频传感器监听。改为**按需单次拉取**（App 回到前台、每次早晚简报、或现有后台守护服务每 30 分钟心跳时注册监听读取 1 帧后立即 `unregisterListener`），耗电量接近 0%。

---

## 4. 端云联动：轻量注入 `LiveContextSnapshot`

为严格遵守 **KV-Cache 静态前缀原则**（见 `MEMORY_ARCHITECTURE_SPEC.md`），健康数据**严禁拼进 System Prompt 头部**，而是作为极简脱敏摘要附在动态上下文快照末尾（控制在 ~40 Tokens 以内）：

```json
{
  "healthToday": {
    "steps": 6420,
    "sleepHours": 5.4,
    "restingHr": 64,
    "workouts": ["running 32m"]
  }
}
```

### 典型主动助理联动场景（受 Silence Gate 约束，绝不烦人）
1. **睡眠不足柔声关怀**：昨晚睡眠 `< 5.5` 小时时，早安简报自动调柔和语气，提醒午间留 20 分钟小憩，不主动催促高强度目标。
2. **运动目标自动打卡**：Health Connect 读到新的跑步/健身记录，若用户存在相关 `Goal`（如“本周跑 15km”），自动更新进度并触发静默 Type 6 撤销通知（“已根据今日跑步记录更新你的周目标进度”）。
3. **傍晚久坐轻提醒**：若 18:30 时 `steps < 2500` 且当天无日程冲突、室外无雨，可由主动感知引擎发一条低优轻提醒。

---

## 5. 隐私与敏感数据红线

1. **端侧优先存储**：原始健康明细只存在本机 Health Connect 与 `expo-sqlite`（表 `health_daily_snapshots`），**永不上传秒级心率曲线或原始传感器流**。
2. **默认仅传日级摘要**：仅当用户在设置页开启「允许 Muse 感知我的运动与睡眠状态」时，才将上述 ~40 Tokens 的日级聚合摘要随对话上下文发给私有后端 `muse-bot`。
3. **透明与可关闭**：设置页提供独立总开关 + 一键清除本地健康缓存 + 直达系统 Health Connect 权限管理页的快捷按钮。

---

## 6. 国行三星（One UI）真机联调配置指南

在你自己的国行三星手机上，只需一次性完成以下 3 步：
1. 打开 **三星健康（Samsung Health）→ 右上角 ⋮ 设置 → Health Connect（健康连接）**。
2. 点击 **应用权限 → 三星健康**，开启「步数、睡眠、心率、血氧、锻炼」的**写入权限**。
3. 打开 **手机设置 → 应用程序 → 三星健康 → 电池**，设为 **不受限制**（防止后台被杀导致睡眠数据早上未及时写入 Health Connect）。
4. 打开 Muse App，在「设置 → 设备感知 → 健康与运动」点击授权，勾选只读权限即可生效。

---

## 7. 给 Coding Agent 的分阶段落地清单

### Phase 1：L1 硬件计步底座（全机型可用）
- [ ] 创建纯 Kotlin Expo Module `modules/muse-health`，实现 `Sensor.TYPE_STEP_COUNTER` 单帧拉取与防重启归零状态机。
- [ ] 在本地 `expo-sqlite` 新增 `health_daily_snapshots` 表，缓存每日聚合结果。

### Phase 2：L2 Health Connect 集成（国行三星满血）
- [ ] 引入 `androidx.health.connect:connect-client:1.1.0` 与 `plugins/withMuseHealth.js`（自动注入权限、`queries` 与 `ViewPermissionUsageActivity` 别名）。
- [ ] 实现 `getHealthAvailability()`、`requestPermissions()` 与 `getDailyHealthSummary()`（聚合昨夜至今日睡眠窗口、心率、血氧、锻炼与步数取 `max`）。
- [ ] 在不支持 Health Connect 的模拟机/机型上验证静默降级至 `sensor_only`，无任何报错弹窗。

### Phase 3：端云上下文与 UI 入口
- [ ] 在 `/settings/health` 实现授权引导页、隐私总开关与“今日健康摘要”调试预览卡片。
- [ ] 将脱敏 `healthToday` 摘要接入 `LiveContextSnapshot`（遵循 KV-Cache 规则），并联动早安简报与运动目标自动进度更新。

# Android 语音唤醒、用量感知与系统级全局入口规范

> **文档定位**：本文档为 `ANDROID_DEEP_DEVICE_CONTROL_SPEC.md` 的进阶扩展规范，专用于指导 AI Coding Agent 在 Expo React Native (Android) 中实现 **全维手机用量感知、离线热词语音唤醒（`Sherpa-ONNX`）、系统默认数字助理（长按电源键全局呼出）、下拉快捷磁贴、来电礼仪感知以及局域网智能家居联动**。

---

## 1. 全维手机用量与数字行为感知（端侧本地聚合）

> **隐私与省电铁律**：所有系统用量流水**绝不直接上传原始明细**，必须在 Kotlin 端侧完成窗口聚合，仅将语义化标签写入 `LiveContextSnapshot.deviceUsage` 上报云端。

| 感知维度 | Android 原生 API | 端侧本地提炼的语义信号 | 触发的贾维斯主动场景 |
| :--- | :--- | :--- | :--- |
| **注意力与作息轨迹** | `UsageStatsManager` (`queryEvents` / `queryUsageStats`) | • `todayWakeTime` / `lastSleepTime`（基于首次解锁与末次熄屏）<br>• `shortVideoMinutesToday`<br>• `recentAppSwitchPattern`（如连续在携程↔小红书↔备忘录切换） | • 凌晨 00:45 仍刷短视频且明早有会 -> 温和劝睡<br>• 检测到密集切换旅游/购物 App -> 主动冒出帮整理对比表 |
| **电量与充放电习惯** | `BatteryManager` + `ACTION_POWER_CONNECTED/DISCONNECTED` | • `forgotChargeLastNight: boolean`<br>• `batteryTempC` / `chargeType` | • 早上拔电电量 < 25% 且今日外出 -> 早安简报置顶提醒快充与带充电宝<br>• 边玩边充温度 > 42°C -> 提示散热 |
| **流量与零耗电定位** | `NetworkStatsManager` + `ConnectivityManager` | • `mobileDataUsedMbToday`<br>• `abnormalBgApp`（后台偷跑流量应用）<br>• `connectedWifiSsid` | • 连上家/公司 Wi-Fi 瞬间 0 耗电判定“已到家/工位”<br>• 发现冷门 App 偷跑 > 500MB 流量 -> 告警并一键跳权限页 |
| **存储空间清理雷达** | `StorageStatsManager` | • `freeStorageGb`<br>• `topCacheApps[]`（仅前 3 大缓存占用） | • 出差/旅行前空间 < 5GB -> 提前列缓存大户清单提醒清理 |
| **音频与社交礼仪** | `AudioManager` + `BluetoothAdapter` + `TelephonyCallback` | • `isOnPhoneCall: boolean`<br>• `ringerMode` (`normal`/`vibrate`/`silent`/`dnd`)<br>• `btDeviceType` (`headset`/`car_kit`) | • 通话中或系统勿扰开启时 -> **100% 静默排队不打扰**<br>• 刚连上车载蓝牙 -> 自动切免提语音简报 |

---

## 2. 语音唤醒体系（真·热词唤醒 + 零耗电物理唤醒）

为兼顾“随时喊一声就醒”的极客体验与日常续航，采用**双轨并行方案**：

### 2.1 轨道 A：端侧离线热词唤醒（“嗨 贾维斯 / Hey Muse”）
- **核心引擎选型**：优先使用开源免费的 **`Sherpa-ONNX` (KWS 关键词检测)** 集成至 `modules/muse-android-agent` Kotlin 模块（商用备选 `@picovoice/porcupine-react-native`）。
- **工作流**：
  1. 仅在用户主动开启「语音唤醒」开关时启动 `foregroundServiceType="microphone"` 常驻服务（16kHz PCM 本地流，**绝不上传任何平时音频**，CPU 占用 1%~3%）。
  2. 本地模型命中热词 -> 震动反馈 + 播放轻提示音 -> 立刻拉起 `/voice` 实时语音对话或后台静默收音。
- **Android 14+ 避坑硬规则（必做）**：
  - **录音焦点礼让（`AudioFocus` / `AudioRecordingCallback`）**：监听到微信语音、系统电话、相机录像启动录音时，后台唤醒服务必须**立即释放 `AudioRecord`**，待对方释放后延迟 `1.5s` 自动恢复监听，绝不抢麦。
  - **状态栏隐私绿点提示**：在设置开关页明确告知用户“开启后系统右上角会显示麦克风占用指示，且额外增加约 4%~8% 日常耗电”。

### 2.2 轨道 B：零耗电“类唤醒”原生入口（日常最推荐）
对于追求 0% 额外耗电、0 抢麦冲突的用户，默认启用以下 3 种瞬间召唤方式：
1. **设为系统默认数字助理（`VoiceInteractionService`）**：用户在系统设置选择 Muse 作为默认助理后，在任意界面**长按电源键**或**屏幕底角斜划**，直接弹出半屏 Muse 语音球，且能顺手读取当前屏幕上下文（全局识屏）。
2. **物理按键 / 蓝牙耳机拦截**：通过无障碍 `onKeyEvent` 监听**连续双击音量下键**，或监听蓝牙耳机 `MEDIA_BUTTON` 单击，手在兜里直接开麦。
3. **下拉控制中心快捷磁贴（`TileService`）**：在 Android 通知栏控制中心注册 2 颗系统磁贴——**「问 Muse」**与**「识屏记一笔」**，下拉一点秒开。

---

## 3. 进阶生活联动：来电代回 & 智能家居中枢

### 3.1 来电状态感知与会后代回草稿
- 通过 `TelephonyCallback` 监听来电状态（仅感知来电号码与是否未接/挂断，**绝不录音通话内容**）。
- 若用户处于 `isInMeetingNow === true` 或 `currentActivity === 'running'` 时挂断/漏接电话，通话结束后 3 秒推送轻量建议：“刚才有老王来电未接，要我用微信/短信回一句‘正在开会，15 分钟后回您’吗？”（点击后仍走 HITL 确认发出）。

### 3.2 局域网智能家居联动（Home Assistant / Webhook）
- 在设置页支持配置局域网智能家居网关（如 Home Assistant URL + Long-Lived Token，存入 `expo-secure-store`）。
- 当端侧检测到 `connectedWifiSsid === HOME_WIFI` 或 `geofence.enter(home_500m)` 时，云端或端侧可直接触发预设场景（如回家前开空调、打开玄关灯、在客厅音箱播报今日快递取件码）。

---

## 4. 新增 TypeScript 契约与 Kotlin 模块扩展

### 4.1 扩展 `LiveContextSnapshot`（补充用量与礼仪字段）
```ts
// src/types/context.ts (追加至 LiveContextSnapshot)
export interface DeviceUsageContext {
  todayWakeTime?: string;             // e.g., "07:22"
  shortVideoMinutesToday: number;
  recentAppSwitchPattern?: 'travel_research' | 'shopping_compare' | 'payment_check' | 'none';
  forgotChargeLastNight: boolean;
  freeStorageGb: number;
  isOnPhoneCall: boolean;
  ringerMode: 'normal' | 'vibrate' | 'silent' | 'dnd';
  connectedWifiSsid?: string;
}
```

### 4.2 新增 Kotlin 原生文件清单（`modules/muse-android-agent/android/...`）
- `UsageAndDeviceMonitor.kt`：封装 `UsageStatsManager`、`NetworkStatsManager`、`StorageStatsManager`、`BatteryManager`、`AudioManager` 的端侧脱敏聚合。
- `WakeWordService.kt`：可选开启的 `microphone` 前台服务 + `Sherpa-ONNX` 离线 KWS 引擎 + `AudioRecordingCallback` 自动让麦逻辑。
- `MuseVoiceInteractionService.kt`：实现 Android 系统 `RoleManager.ROLE_ASSISTANT`，支持长按电源键全局召唤与屏幕辅助信息捕获。
- `MuseQuickTileService.kt`：注册下拉控制中心「问 Muse」「识屏记一笔」快捷磁贴。
- `CallStateObserver.kt`：基于 `TelephonyCallback` 感知通话结束与未接来电，触发会后代回建议。

---

## 5. 给 Coding Agent 的实施顺序

1. **Step 1（零风险优先）**：先实现 `UsageAndDeviceMonitor.kt`，在 `/settings/sensing` 增加「手机用量与作息聚合预览」卡片，验证能正确算出起床时间、忘充电状态、可用存储和通话勿扰状态。
2. **Step 2（零耗电全局入口）**：实现 `MuseQuickTileService.kt`（下拉磁贴）与 `MuseVoiceInteractionService.kt`（默认助理长按电源键呼出）。
3. **Step 3（可选真·热词唤醒）**：集成 `Sherpa-ONNX` AAR 与 `WakeWordService.kt`，重点测试微信发语音/接电话时的**自动让麦与 1.5s 后恢复**闭环。
4. **Step 4（生态联动）**：实现来电会后代回建议与 Home Assistant Webhook 动作配置页。

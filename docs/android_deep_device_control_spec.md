# Android 深度控机与系统级交互能力规范（Device Control & System Integration）

> **文档定位**：本规范系统定义 Muse / Jarvis 在 **Android（非 Root）+ Expo Dev Build** 环境下对手机本体的全部控制能力、安全边界与端侧工具契约，覆盖 **系统日历深度读写、系统闹钟、通知栏 `RemoteInput` 静默快捷回复、应用使用时长感知、以及无障碍跨 App 自动化**。

## 1. 控机能力 4 层架构（按速度与无感程度分级）

云端 Agent 必须遵循“能静默 API 就绝不占屏、能通知直回就绝不切前台、最后才动用无障碍”的调度原则：

| 层级 | 底层机制 | 典型能力 | 耗时与屏占 | 授权方式 | 
| ----- | ----- | ----- | ----- | ----- | 
| **L1 系统 API 直连** | `expo-calendar`、`expo-contacts`、`AlarmClock` Intent、`Health Connect` | **日历增删改查**、设系统闹钟/倒计时、匹配通讯录、读写运动睡眠、Deep Link 拉起导航/打车 | `0.2~0.5s` · **不占屏幕** | 运行时标准权限 | 
| **L2 通知栏与使用感知** | `NotificationListenerService` + `RemoteInput` + `UsageStatsManager` | 实时捕获账单/取件码/消息通知、**后台静默直接回复微信/Slack**、熬夜与沉迷时长提醒 | `0.3s` · **不占屏幕** | 通知使用权 / 使用情况访问权限 | 
| **L3 无障碍跨 App 引擎** | `AccessibilityService` + `UiTreeCompressor` + `NativeSafetyGuard` | 美团点单、淘宝加购、微信翻群聊、物业报修等无 API 场景 | `1.5~3s/步` · **占用前台屏幕** | 无障碍服务（带顶部急停条） | 
| **L4 系统安全铁律** | Android `FLAG_SECURE` & 沙盒隔离（非 Root 无法突破） | **严禁/无法读取**：银行密码键盘、指纹/人脸支付弹窗、其他 App 未发过通知的私有数据库 | 天然安全兜底 | 强制移交用户本人点击 | 

## 2. L1 核心能力详解：日历、闹钟与通讯录深度联动

### 2.1 系统日历深度读写（`expo-calendar` / `CalendarContract`）

* **多源日历统一读取**：可读取手机上已同步的所有日历源（系统本地日历、Google Calendar、小米/华为日历、同步至系统的飞书/钉钉/企业邮箱日历）。

* **静默与审批双态写入**：

  * **读取与冲突检测（免审批）**：随时读取未来 7\~30 天日程，计算两场会议间的通勤耗时，判断是否在开会中（`isInMeetingNow`）。

  * **新建 / 修改 / 删除日程**：

    * 用户口头明确要求新建个人日程（如“明天下午 3 点提醒我交水电费”）：直接写入并弹出确认气泡。

    * 涉及修改已有重要会议或含外部参会人日程：必须先渲染 **HITL 审批卡**，批准后再调用 `Calendar.createEventAsync` / `updateEventAsync`。

  * **智能多级提醒**：创建出行/航班/面试类日程时，自动附带 `alarms: [{ relativeOffset: -120 }, { relativeOffset: -30 }]`（提前 2 小时 + 提前 30 分钟双提醒）。

### 2.2 系统闹钟与倒计时（Android `AlarmClock` Intent）

日历提醒容易错过，真正叫醒或强提醒必须用系统闹钟：

* 通过 Kotlin 原生模块发送 `AlarmClock.ACTION_SET_ALARM`（附 `EXTRA_HOUR`、`EXTRA_MINUTES`、`EXTRA_MESSAGE`、`EXTRA_SKIP_UI = true` 实现静默设定）或 `ACTION_SET_TIMER`（如“15 分钟后关火”）。

### 2.3 通讯录与系统直达（`expo-contacts` + `Linking`）

* 读取姓名与手机号/邮箱，用于模糊指代消歧（如“给老王发邮件”自动匹配邮箱）。

* 一键拉起 Deep Link：高德/百度地图导航（`amapuri://route/plan/...`）、系统拨号盘、微信扫一扫或特定设置页。

### 2.4 审批后发短信与一键拨号（`SmsManager` + `ACTION_CALL`）

面向“帮我给老王发条短信说我晚到 10 分钟”或“帮我打给张医生”的高频控机场景，统一收归 L1 原生通信能力，并强制绑定 HITL 审批闭环：

* **发送短信（双模式）**：
  * **审批后静默直发（默认）**：先通过 `expo-contacts` 消歧联系人并展示 **HITL 审批卡**（清晰列出收件人姓名、手机号、短信全文与默认 SIM 卡槽）；用户点「批准」后，Kotlin 调用 `SmsManager.getDefault()`（Android 12+ 使用 `context.getSystemService(SmsManager::class.java)`）的 `sendMultipartTextMessage()` 自动拆分超长中文短信（`> 70` 字）并静默发送，同时监听 `SENT` `PendingIntent` 回传真实送达状态。
  * **无权限降级预填**：若用户未授 `SEND_SMS` 权限，自动降级为 `Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$phone"))` + `putExtra("sms_body", text)`，拉起系统短信并预填内容，由用户手动点发送。
* **拨打电话（双模式）**：
  * **审批后直接呼出（`ACTION_CALL`）**：需要 `CALL_PHONE` 权限；HITL 审批卡确认号码后直接发起呼叫（可选 `EXTRA_START_CALL_WITH_SPEAKERPHONE` 控制免提）。
  * **免权限拉起拨号盘（`ACTION_DIAL`）**：未授 `CALL_PHONE` 时自动降级拉起系统拨号盘并预填号码。
* **硬安全红线（Kotlin 原生层写死，不可绕过）**：
  * `device.send_sms` 与 `device.place_call` **强制 `requiresUserConfirm: true`**，未携带有效已审批 token 时原生层直接拒绝执行。
  * 严禁自动向紧急号码（`110 / 119 / 120 / 122 / 911`）或付费特服短号发起静默呼叫/短信；遇到此类号码一律降级为 `ACTION_DIAL` 交由用户本人手动拨打。
  * 双卡手机（如国行三星双 SIM）支持读取默认语音/短信卡槽（`SubscriptionManager.getDefaultSmsSubscriptionId()`），避免切错副卡发错号码。

## 3. L2 Android 独门能力：通知栏 `RemoteInput` 静默回消息 & 使用时长

### 3.1 不打开 App 直接回复微信/钉钉/Slack（`RemoteInput`）

这是 Android 上极具“贾维斯感”的隐藏能力：

1. **捕获动作句柄**：`MuseNotificationListener` 监听到新消息通知（`StatusBarNotification`）时，检查 `notification.actions` 中是否包含 `RemoteInput`（微信、QQ、WhatsApp、Slack、Telegram 的通知均支持）。

2. **缓存通知句柄**：在 Kotlin 内存中按 `notificationKey` 缓存该 `Action`（含 `PendingIntent` 与 `RemoteInput`），有效期 `30 分钟`，同时将发送人、App 来源与消息摘要上报云端。

3. **审批后后台直发**：用户下达“帮我回复刚才老王的微信：好的，我半小时后到”并点击批准后，云端下发 `device.reply_notification` 指令 -> Kotlin 原生模块构造 `Bundle` 填入文本并触发 `pendingIntent.send()` -> **微信消息直接发出，全程无需切换屏幕或打开微信**。

### 3.2 应用使用时长与专注守护（`UsageStatsManager`）

* 授权 `PACKAGE_USAGE_STATS` 后，仅在**特定触发点**（如凌晨 00:30 后仍亮屏、或每日 21:30 晚安复盘时）聚合读取当天各 App 前台时长摘要（如“今日短视频 112 分钟、工作沟通 85 分钟”）。

* **严禁高频上传明细**：仅上传 Top 5 分类汇总，配合 `Goals` 与明日早会日程生成温和的早睡或专注提醒。

## 4. 完整端侧控机工具契约（TypeScript Spec）

云端 Agent 通过 WebSocket 下发 `DeviceToolCallRequest`，由客户端路由至 Expo JS API 或 `MuseAgentModule (Kotlin)` 执行：

```
// src/types/deviceTools.ts

export type DeepDeviceToolCall =
  // --- L1: 日历、闹钟与直达 ---
  | {
      tool: 'device.calendar_list_events';
      args: { startDateIso: string; endDateIso: string; includeAllAccounts?: boolean };
    }
  | {
      tool: 'device.calendar_upsert_event';
      args: {
        eventId?: string;             // 有值则更新，无值则新建
        title: string;
        startDateIso: string;
        endDateIso: string;
        location?: string;
        notes?: string;
        alarmOffsetsMinutes?: number[]; // e.g., [-60, -15]
      };
      requiresUserConfirm: boolean;
    }
  | {
      tool: 'device.calendar_delete_event';
      args: { eventId: string; titleSnapshot: string };
      requiresUserConfirm: true;      // 删除日程强制 HITL 审批
    }
  | {
      tool: 'device.set_alarm_or_timer';
      args: { mode: 'alarm' | 'timer'; hour?: number; minute?: number; durationSec?: number; label: string };
    }
  | {
      tool: 'device.open_deep_link';
      args: { uri: string; fallbackPackage?: string };
    }
  | {
      tool: 'device.send_sms';
      args: {
        phoneNumber: string;
        recipientName?: string;
        body: string;
        subscriptionId?: number;      // 双卡可选指定 SIM 卡槽
        fallbackToComposer?: boolean; // 无 SEND_SMS 权限时拉起系统短信预填
      };
      requiresUserConfirm: true;      // 发短信强制 HITL 审批
    }
  | {
      tool: 'device.place_call';
      args: {
        phoneNumber: string;
        recipientName?: string;
        mode: 'direct_call' | 'dialer_only';
        speakerphone?: boolean;
      };
      requiresUserConfirm: true;      // 拨打电话强制 HITL 审批
    }
  // --- L2: 通知栏直回与使用统计 ---
  | {
      tool: 'device.reply_notification';
      args: { notificationKey: string; replyText: string; senderName: string; appName: string };
      requiresUserConfirm: true;      // 代发回复强制 HITL 审批
    }
  | {
      tool: 'device.get_usage_summary';
      args: { range: 'today' | 'last_24h' };
    }
  // --- L3: 无障碍跨 App 自动化 (详见 ANDROID_ACCESSIBILITY_AGENT_SPEC.md) ---
  | {
      tool: 'device.android_phone_use';
      args: { goal: string; targetPackage?: string; maxSteps?: number };
    };

```

## 5. Android 权限分级与防滥用护栏

1. **按需渐进授权（不一次性吓退用户）**：

   * 日历、闹钟、通讯录：在用户第一次说“帮我查日程 / 设闹钟”时再弹出系统授权。

   * 通知使用权、使用情况访问、无障碍服务：收敛在 `/settings/android-permissions` 检查清单页，清晰标注每个权限开启后解锁的具体场景。

2. **原生层写死不可绕过的安全红线**：

   * `device.reply_notification`、`device.calendar_delete_event`、`device.send_sms` 与 `device.place_call` **强制 `requiresUserConfirm: true`**，客户端收到后必须先在聊天流渲染 HITL 审批卡，用户未点批准前 Kotlin 原生层拒绝执行。

   * 遇到密码键盘、`FLAG_SECURE` 界面、金融转账与支付确认按钮，自动挂起并交还人工操作。

## 6. 给 Coding Agent 的实施清单

1. **JS 层工具分发器（`src/services/realtime/DeviceToolDispatcher.ts`）**：

   * 接入 `expo-calendar` 实现 `calendar_list_events`、`calendar_upsert_event`、`calendar_delete_event`（自动选取默认可写日历账户，并在返回结果中附带冲突事件摘要）。

   * 接入 `expo-contacts` 与 `Linking.openURL`。

2. **Kotlin 原生模块扩展（`modules/muse-android-agent/`）**：

   * 新增 `SystemClockHelper.kt`：封装 `AlarmClock.ACTION_SET_ALARM` 与 `ACTION_SET_TIMER`（支持静默设置）。

   * 在 `MuseNotificationListener.kt` 中新增 `pendingReplyActions: ConcurrentHashMap<String, ReplyActionHolder>`，暴露 `replyToNotification(key, text)` 给 JS/TS 调用，并自动清理超过 30 分钟的过期句柄。

   * 新增 `UsageStatsHelper.kt`：聚合查询当日各应用前台使用时长，仅返回汇总数据。

   * 新增 `PhoneCommsHelper.kt`：封装 `SmsManager.sendMultipartTextMessage`（含发送结果回调与双卡 `SubscriptionManager` 支持）及 `ACTION_CALL` / `ACTION_DIAL` 降级拨号，内置紧急号码拦截与 `SEND_SMS` / `CALL_PHONE` 运行时权限检查。

3. **测试验证**：

   * 在设置页「Dev 工具箱」中验证：① 1 秒读取明天日程并创建带 2 个提醒的测试事件；② 设一个 1 分钟后的系统闹钟；③ 用另一台手机给自己发一条微信，验证在无需打开微信的情况下通过审批卡直接静默回复成功。
# Muse App（Android 版）— 多信号融合主动感知与私人管家引擎规范

> **文档定位**：定义 Muse 如何利用 Android 系统级被动事件信号（零 Root、零高频轮询），通过 **多信号交叉融合（Context Fusion）+ 投递礼仪门控（Delivery Etiquette）** 实现“懂分寸、不烦人、该出手时惊艳”的私人管家级主动服务。
> **关联基线**：严格对齐 `FINAL_ARCHITECTURE_LOCK_IN.md`、`ANDROID_NOTIFICATION_AND_WIDGET_SPEC.md`、`ANDROID_DEEP_DEVICE_CONTROL_SPEC.md`、`ANDROID_HEALTH_AND_FITNESS_DATA_SPEC.md` 与 `ANDROID_ON_DEVICE_AI_SPEC.md`。

---

## 1. 核心理念：为什么“多信号融合”才是真管家？

普通 App 的主动推送之所以让人反感，是因为它只看单一维度（例如死板地在每天 18:00 弹推送），完全不管用户此刻正在开会、接电话还是还在加班。

Muse 的主动感知引擎遵循 **4 步闭环**：
1. **被动事件采集（零轮询省电）**：全部基于 Android 系统 `BroadcastReceiver` / `NetworkCallback` / `ContentObserver` 被动触发，平时 CPU 休眠零耗电。
2. **多信号交叉融合（Context Fusion）**：将 2–3 个独立信号合并推断出当前精准生活场景（`UserMomentState`），单一弱信号绝不直接触发弹窗。
3. **投递礼仪与打扰预算（Delivery Etiquette）**：结合通话/勿扰/亮屏状态决定“现在推、暂存等空闲再推、还是只悄悄更新桌面卡片”，并受每日打扰预算硬约束。
4. **多通道无感触达**：按紧急度分流至 **桌面 W3 焦点卡片**、**耳机轻声 TTS**、**早/晚简报** 或 **Heads-Up 横幅**。

---

## 2. Android 系统感知信号全表（零 Root）

除已有模块（日历、通知栏、Health Connect、使用时长）外，端侧 `modules/muse-context-fusion`（纯 Kotlin）统一收口以下 6 组核心系统信号：

| 信号组 | Android 权限 | 底层被动监听机制 | 提取的精准状态 |
| :--- | :--- | :--- | :--- |
| **1. Wi-Fi 与蓝牙外设** | `ACCESS_WIFI_STATE` / `BLUETOOTH_CONNECT` | `ConnectivityManager.NetworkCallback` + `BluetoothDevice.ACTION_ACL_CONNECTED` | 是否连上 **家里 Wi-Fi** / **公司 Wi-Fi**（零漂移地点锚点）、是否连上 **车机蓝牙** / **蓝牙耳机** |
| **2. 充电与电量** | **无需敏感权限** | `ACTION_POWER_CONNECTED` / `DISCONNECTED` / `BatteryManager` | 睡前插电时刻、当前电量百分比、是否在充电 |
| **3. 勿扰 / 通话 / 亮屏** | `READ_PHONE_STATE`（通话态可选） | `NotificationManager.currentInterruptionFilter` / `ACTION_SCREEN_ON` / `TelephonyCallback` | 是否正在通话、是否开启勿扰/静音、当前是否正在看手机 |
| **4. 短信与通话记录兜底** | `READ_SMS` / `READ_CALL_LOG`（用户按需开启） | `ContentObserver` 监听新短信/未接来电 | 通知栏被误滑后的银行账单、还款日、航变、滞留快递；通讯录重要联系人未接来电 |
| **5. 仅监听截图目录** | `READ_MEDIA_IMAGES`（按需开启） | `ContentObserver` 严格过滤 `RELATIVE_PATH LIKE '%Screenshots%'` | 仅在用户刚截完图时触发本地 ML Kit OCR（**绝不扫描私密相册**） |
| **6. 活动状态识别** | `ACTIVITY_RECOGNITION` | Activity Recognition Transition API | 当前处于 `still`（静止）、`walking`（步行）、`in_vehicle`（乘车） |

---

## 3. 实时场景状态机（`UserMomentState`）

端侧在本地 `MMKV` 维护一份极轻的实时状态快照（每次被动事件触发时原地更新，绝不高频上报云端）：

```ts
export interface UserMomentState {
  /** 基于 Wi-Fi SSID 锚点 + 活动状态推断的场所 */
  place: 'home' | 'office' | 'commuting' | 'outside' | 'unknown';
  /** 音频外设状态（决定文字还是轻声语音播报） */
  audioRoute: 'car_bluetooth' | 'earbuds' | 'speaker' | 'in_call';
  /** 注意力与可打扰度 */
  attention: 'active_using' | 'screen_off' | 'dnd_or_silent' | 'bedtime_charging';
  /** 物理活动状态 */
  activity: 'still' | 'walking' | 'running' | 'in_vehicle';
  /** 电量上下文 */
  battery: {
    level: number;        // 0..100
    isCharging: boolean;
  };
  /** 派生出的实时免打扰标记 */
  isBusyOrUnavailable: boolean; // in_call || dnd_or_silent || in_meeting
  updatedAt: number;
}
```

> **零成本地点配置**：首次引导或设置页中，用户只需在家里点一次「记住当前 Wi-Fi 为家」、在公司点一次「记住当前 Wi-Fi 为公司」，即可替代高耗电的后台 GPS 围栏，实现进出门毫秒级精准触发。

---

## 4. 10 大“多信号融合”私人管家剧本（Playbooks）

| # | 剧本名称 | 多信号交叉触发条件（AND） | 私人管家主动动作 | 默认投递通道 | 冷却期 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **下班顺路取件** | 本地有未取快递码（短信/通知） + **断开公司 Wi-Fi**（或连上家里 Wi-Fi） | 弹出取件码与驿站/丰巢位置卡片，附「已取」一键消掉 | L2 轻通知 + W3 卡片 | 同单号 12h |
| **2** | **睡前防漏闹钟** | **22:00 后插上充电器** + 明日 `09:00` 前有重要日程/航班 + 未设对应闹钟 | 轻推卡片：“明早 8:30 有产品评审，要帮你设 7:15 闹钟吗？”（一键批准直设） | L2 轻通知 / W3 卡片 | 每日 1 次 |
| **3** | **出门低电量预警** | 30 分钟后有外出日程 + 电量 `< 35%` + 未充电 | 提前轻提醒补电或带充电宝 | L2 轻通知 | 6h |
| **4** | **上车通勤播报** | **连上车载蓝牙** + 未来 2 小时有外出日程或路况异常 | 自动轻声 TTS 播报下一场日程与预计耗时；非紧急 HITL 审批暂缓至下车 | 车载语音播报（免看屏） | 2h |
| **5** | **戴耳机无缝听简报** | **连上蓝牙耳机** + 存在未读早安/晚间简报 | 在通知/桌面弹出轻入口或按偏好自动轻声播报 30 秒核心摘要 | 耳机 TTS | 每日 2 次 |
| **6** | **未接重要来电闭环** | 通讯录重要联系人未接来电 + **30 分钟内未回拨** + 当前非通话态 | 温和询问：“刚才老王来电未接，要发条短信说明还是回拨？”（接 `device.send_sms` / `place_call`） | W3 卡片 + L2 轻通知 | 同联系人 4h |
| **7** | **随手截屏即办事** | `Screenshots/` 新增截图 + 本地 OCR 命中日程海报 / 地址 / 账单 | **不弹打扰横幅**，仅在 W3 卡片或通知栏悄悄亮一条建议：“刚截了周六活动海报，要加进日历吗？” | L0 桌面卡片 / 静默通知 | 5 分钟 |
| **8** | **睡眠不足午休关怀** | 昨晚 Health Connect 睡眠 `< 5.5h` + 今日日程密集 + `12:30–13:30` 处于静止 | 不催促低优待办，轻声建议午休 20 分钟并附「设 20 分钟小睡闹钟」按钮 | L1 午间卡片 | 每日 1 次 |
| **9** | **出发拖延升级提醒** | 重要外出会议距开始 `≤ 路程耗时 + 15m` + 活动态仍为 `still`（未出发） | 升级为强提醒横幅 + 一键拉起高德/百度导航 | L3 Heads-Up 横幅 | 单事件 1 次 |
| **10** | **账单/航变防漏兜底** | `READ_SMS` 正则命中 3 天内信用卡还款 / 航班延误变更 + 日历尚未记录 | 自动提醒核对或一键写入日历提醒 | L1 早安简报 / L2 轻通知 | 同事件 24h |

---

## 5. 投递礼仪门控与“每日打扰预算”（Delivery Etiquette Gate）

### 5.1 四级克制投递阶梯
绝不把所有感知都做成响铃弹窗，默认按价值分级：
- **L0 隐形呈现（默认主力）**：只静默刷新 **桌面 W3 焦点卡片** 与 App 内 Feed，不发系统通知。
- **L1 聚合进简报**：自动攒进早安（08:00）或晚安（21:30）简报，一次看完。
- **L2 轻触达通知**：走 `muse_proactive` 通道（无声或极轻震动，不强弹横幅）。
- **L3 强触达横幅**：仅限 **HITL 高风险审批**、**即将迟到/航变等强时效提醒** 走 `IMPORTANCE_HIGH` 顶部横幅。

### 5.2 暂存队列与“最佳递出时机”（Deferred Queue）
当 `UserMomentState.isBusyOrUnavailable === true`（正在通话、开了勿扰、正在开会、或连着车机驾驶中）时：
- 所有 L2 非紧急提醒自动进入本地 `deferred_proactive_queue` 暂存（TTL `2 小时`，过期自动丢弃，绝不推过时废话）；
- 当检测到 **挂断电话 2 分钟后**、**解除勿扰** 或 **用户主动解锁亮屏持续 30 秒** 时，从队列取出最高优的 1 条优雅递出。

### 5.3 每日打扰预算与自学习降权
- **硬预算**：每天由管家主动发起的 L2/L3 非紧急提醒默认上限 **`4` 条**（HITL 审批与用户主动设定的闹钟不计入预算）；额度用完后其余全部降级为 L0 桌面卡片。
- **负反馈秒收敛**：每条主动提醒展开态自带轻量反馈「不再提醒此类」，点击后立即写入个人偏好表（`proactive_preferences`），永久关闭或降级该剧本。

---

## 6. 隐私安全与权限最小化红线

1. **全部默认关闭、按需单点开启**：设置页提供「管家感知中心」，将 Wi-Fi 地点、蓝牙外设、截图识别、短信兜底、未接来电拆分为独立开关，每项用一句话写明“开启后能帮你做什么、不上传什么”。
2. **数据不出机优先**：
   - `Screenshots/` 监听严格校验路径与文件名，绝不读取相机胶卷或其他相册目录；
   - 短信与未接来电优先在手机端走 L0 正则 / 端侧小模型过滤，**仅把匹配到的单条结构化结果（如还款日期、取件码）纳入上下文，严禁整箱同步用户短信或通话记录到云端**。

---

## 7. 给 Coding Agent 的分阶段落地清单

### Phase 1：零敏感权限场景底座（最先落地，0 授权摩擦）
- [ ] 在 `modules/muse-context-fusion` 实现充电/电量、亮屏/息屏、勿扰模式、蓝牙音频路由的被动监听。
- [ ] 在本地 `MMKV` 维护 `UserMomentState` 状态机，并在 `/settings/diagnostics` 增加实时场景状态预览。
- [ ] 落地剧本 #2（睡前插电防漏闹钟）与 #3（出门前低电量预警）。

### Phase 2：投递礼仪门控与 Wi-Fi 地点锚点
- [ ] 在设置页增加「记住当前 Wi-Fi 为家 / 公司」一键锚点配置。
- [ ] 实现 `DeliveryEtiquetteGate`（通话/勿扰暂存队列 + 每日 `4` 条打扰预算 + 冷却去重）。
- [ ] 落地剧本 #1（离公司/到家取件码）、#4（上车播报）与 #8（睡眠不足午休关怀）。

### Phase 3：深度生活线索增强（按需开启）
- [ ] 实现 `Screenshots/` 目录专属 `ContentObserver` + ML Kit 本地 OCR（剧本 #7）。
- [ ] 实现端侧 L0 短信正则兜底（还款/航变/取件码）与重要联系人未接来电 30 分钟闭环（剧本 #6、#10）。

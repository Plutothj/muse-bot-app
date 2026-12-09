# Muse App（Android 版）— 切后台续生成、微信同款顶部横幅通知与无感续接规范

> **文档定位**：定义用户在对话发出后、Muse 尚未回复完成即切到后台（或锁屏/切换其他 App）时的端云全链路行为，确保后端不因断流中止生成、回复完成后手机顶部如微信般丝滑弹出 **Heads-Up 悬浮横幅通知**，且点回 App 后消息完整衔接、不丢字、不重复。
> **关联基线**：严格对齐 `FINAL_ARCHITECTURE_LOCK_IN.md`、`ANDROID_NOTIFICATION_AND_WIDGET_SPEC.md` 与 `BACKEND_MASTRA_IMPLEMENTATION_PLAN.md`。

---

## 1. 核心痛点与目标体验

在普通 Web/RN 聊天 App 中，用户发完一条需要思考 10–30 秒的问题后如果立刻切回桌面刷别的 App，通常会遇到两个糟糕体验：
1. **断流丢失**：Android 切后台数秒后挂起 JS 线程的 `fetch/SSE` 连接，后端误以为用户取消而中止生成，切回来变成空白或报错。
2. **毫无感知**：就算后端生成完了，用户也不知道已经回好了，只能反复切回 App 刷新。

**Muse 的目标体验**：
- 用户发完消息随时可切走；
- 后端独立跑完并落库，回复就绪瞬间通过常驻长连接触发 **微信同款顶部滑出横幅**（带 `MuseBall` 头像 + 精简预览 + 支持直接在横幅里打字追问）；
- 点击横幅或稍后切回 App，完整回复已就位在聊天流底部，零闪烁、零重复。

---

## 2. 端云全链路时序架构

```mermaid
sequenceDiagram
    participant User as "用户 / 手机"
    participant App as "Muse App (前台/后台)"
    participant FG as "Android Foreground Service (WS)"
    participant Server as "muse-bot 后端 (runRegistry)"

    User->>App: 发送消息 (clientMessageId)
    App->>Server: POST /v1/chat/stream (附 deviceId)
    User->>User: 切到桌面 / 打开其他 App
    Note over App: AppState 变为 background<br/>前台 SSE 可能被系统挂起
    Server->>Server: 忽略 HTTP 断流，独立继续生成并落库
    Server->>FG: WS 推送 chat_reply_ready (含 previewText)
    FG->>User: App 不在前台 -> 弹出 IMPORTANCE_HIGH 顶部横幅
    alt 用户在横幅直接回复
        User->>FG: RemoteInput 提交追问 (不打开 App)
        FG->>Server: 后台提交新消息并原地更新横幅
    else 用户点击横幅回到 App
        User->>App: Deep Link (muse://chat/:threadId?messageId=...)
        App->>Server: GET /v1/messages/:id/resume?afterSeq=...
        App->>User: 写入 SQLite 并无缝展示完整回复
    end
```

---

## 3. 后端 `muse-bot` 改造规范（3 处关键点）

### 3.1 解耦 LLM 生成与 HTTP 响应流（最核心防坑）
- **禁止行为**：严禁把 Hono 请求的 `c.req.raw.signal` 直接传给 AI SDK `streamText({ abortSignal })`——否则用户一锁屏或切后台，HTTP 连接断开就会把正在生成的回答直接杀掉。
- **正确做法**（`src/services/chatStream.ts`）：
  1. 每次对话在 `runRegistry` 中创建独立的 `AbortController`，**仅当用户主动点击前端「停止生成」按钮调用 `POST /v1/runs/:runId/abort` 时**，才触发 `controller.abort()`。
  2. 后台异步循环消费 LLM 流并按节流批次写入 Drizzle/LibSQL（每 `500ms` 或每 `20` 个 delta 落一次库，避免逐 token 写 SQLite），同时向当前活跃的 HTTP SSE 流转发；若 HTTP 流已关闭，捕获写入异常并静默忽略，**继续跑完生成并落终态 `status = 'done'`**。

### 3.2 回复完成后经 WebSocket 下发 `chat_reply_ready`
当一条 `assistant` 回复落库为 `done` 时，后端立即通过 `deviceHub.sendToDevice(deviceId, payload)` 推送精简通知事件：

```ts
export interface ChatReplyReadyEvent {
  type: 'chat_reply_ready';
  messageId: string;
  threadId: string;
  threadTitle?: string;          // 主对话为空，侧边对话传标题
  previewText: string;           // 剥离 Markdown 符号后的前 80 字纯文本
  emotion: 'calm' | 'happy' | 'thinking' | 'asking';
  sensitive?: boolean;
  createdAt: number;
  deepLink: string;              // "muse://chat/{threadId}?messageId={messageId}"
}
```
> **为什么剥离 Markdown**：通知横幅不支持渲染 `**加粗**`、`###` 和代码块，后端生成 `previewText` 时统一做纯文本清洗，避免横幅里出现丑陋的 `**` 符号。

### 3.3 断线补齐接口（`GET /v1/messages/:messageId/resume`）
- 返回 `{ status: 'streaming' | 'done' | 'failed', fullText, partsJson, lastSeq }`，客户端切回前台或点击横幅时调用，按 `messageId` 幂等覆盖本地 SQLite，绝不产生重复气泡。

---

## 4. Android 端侧实现规范（`muse-app`）

### 4.1 三态路由：何时弹系统顶部横幅？

端侧收到 `chat_reply_ready` 后，严格按当前可见状态分流，绝不打扰正在看对话的用户：

| 当前 App 状态 | 展示方式 | 原因 |
| :--- | :--- | :--- |
| **前台 + 停留在同一 `threadId` 对话页** | **不弹任何通知** | 聊天列表已实时渲染完成，弹窗多余 |
| **前台 + 停留在其他页面**（如目标页/设置页/另一侧边对话） | **应用内 Liquid Glass 顶部悬浮胶囊** | 优雅不跳出系统风格，点击直达该对话 |
| **后台（`AppState !== 'active'`）或锁屏** | **Android 原生 Heads-Up 顶部横幅** | 像微信一样从屏幕顶部滑下，第一时间触达 |

### 4.2 微信同款顶部横幅原生配置铁律（`modules/muse-notifications`）

要确保在 Android 12–16（含国行三星 One UI）上真正从顶部滑出悬浮横幅，以下 5 项缺一不可：

1. **通道优先级必须 `IMPORTANCE_HIGH`**：使用 `muse_chat` 通道（`NotificationManager.IMPORTANCE_HIGH`），且必须启用提示音或短震动（完全静音的通道在多数 ROM 上会被系统降级为状态栏静默图标，不弹横幅）。
2. **`MessagingStyle` + 圆形 `MuseBall` 头像**：
   - 将发送人 `Person` 设为 `name = "Muse"` + 圆形 `MuseBall` 表情图（按 `event.emotion` 匹配），滑出视觉与微信/iMessage 原生体验一致。
3. **内置 `RemoteInput` 直接回复**：
   - 绑定「回复」Action，用户在横幅里直接打字发送后，由 `MuseNotificationActionReceiver` 后台调用发消息接口，**原地把用户的回复追加到横幅中并切换为“Muse 正在回复…”**，无需切出正在刷的 App。
4. **按 `threadId` 聚合防刷屏**：
   - 同一 `threadId` 使用稳定的整型 `notificationId = threadId.hashCode()`，连续发来多条回复时在同一张横幅内追加上下文（最多展示最近 3 条），不把通知栏塞满。
   - 当用户切回该 `threadId` 对话页时，自动调用 `notificationManager.cancel(threadId.hashCode())` 清除对应通知。
5. **锁屏隐私保护**：
   - 若用户开启“锁屏隐藏详情”，设置 `setVisibility(NotificationCompat.VISIBILITY_PRIVATE)` 并通过 `setPublicVersion(...)` 提供脱敏副本（仅显示 `Muse · 发来一条新消息`）。

### 4.3 切回前台的无感续接逻辑

在 `ChatScreen`（`app/(drawer)/index.tsx`）中监听 `AppState` 变化：
- 当状态从 `background` / `inactive` 切回 `active` 时：
  1. 扫描当前 `threadId` 本地 SQLite 中是否仍有 `status === 'streaming'` 的消息，或收到过尚未拉取全量的 `chat_reply_ready` 标记；
  2. 调用 `GET /v1/messages/:messageId/resume?afterSeq={lastSeq}` 拉取完整内容，按 `messageId` 幂等更新本地 SQLite 与 `useMuseStore`；
  3. 同时清除 `muse_chat` 通道里该 `threadId` 的系统通知，并若用户原本在底部则平滑滚动至最新消息。

---

## 5. 国行手机悬浮横幅权限核对清单

即使代码全部正确，Android 厂商 ROM 的通知开关仍可能拦截横幅，建议在 App 的「设置 → 通知自检」里引导用户一次性确认：

- **国行三星（One UI）**：
  1. `设置 → 通知 → 通知弹出窗口风格`：选择「简要」或「详细」；
  2. `设置 → 应用程序 → Muse → 通知 → 通知类别 → Muse 消息与回复`：确认开启 **「显示为弹出窗口」**；
  3. `设置 → 应用程序 → Muse → 电池`：设为 **「不受限制」**（防止后台 WebSocket 休眠）。
- **国行小米 / OPPO / vivo**：
  - 在应用通知设置中确认开启 **「悬浮通知」**，并在省电策略中允许 Muse 后台运行。

---

## 6. 给 Coding Agent 的端云联调验收清单

- [ ] **后端断流不中断**：改造 `muse-bot` 的 `chatStream.ts`，验证客户端发完消息 1 秒后强行断开 HTTP SSE，后端依然把完整回复生成完并落库 `status = 'done'`。
- [ ] **WS 推送信令**：验证生成完成瞬间，`deviceHub` 向在线手机下发 `chat_reply_ready`（`previewText` 已剥离 Markdown 符号）。
- [ ] **后台顶部横幅弹出**：真机发一条耗时 5 秒以上的复杂问题 → 立刻按 Home 键切回桌面 → 回复完成时屏幕顶部丝滑滑出 `MuseBall` 头像横幅通知。
- [ ] **前台静默不重复**：停留在当前聊天页等待回复完成 → 确认**不弹**系统横幅、**不出现**重复气泡。
- [ ] **点击横幅无缝续接**：点击顶部横幅跳转回 Muse → 完整回复立即可见、通知自动消除；测试横幅内 `RemoteInput` 直接追问闭环。

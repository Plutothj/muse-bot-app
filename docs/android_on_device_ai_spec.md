# Muse App（Android 版）— 端侧小模型（On-Device AI）与端云协同架构规范

> **文档定位**：规划 Muse Android 客户端引入端侧轻量 AI 模型后的完整能力边界、引擎选型、9 大高价值端侧场景、隐私脱敏闭环与电量/内存管控铁律。
> **关联基线**：严格对齐 `FINAL_ARCHITECTURE_LOCK_IN.md`、`MEMORY_ARCHITECTURE_SPEC.md` 与 `ANDROID_HEALTH_AND_FITNESS_DATA_SPEC.md`。
> **接入节奏红线**：端侧推理引擎包含较重 C++ 编译链，**必须作为独立增强阶段（Feature Flag 隔离）**，在主线 App 与核心原生模块稳定后再合入，避免在 MVP 阶段干扰 Windows 原生构建。

---

## 1. 端云协同定位：四层计算漏斗

端侧小模型不是为了替代云端旗舰模型，而是作为云端大脑前的 **「零延迟隐私滤网 + 离线整理员」**，将 70%–85% 琐碎、高频、高隐私的手机端信息在本地消化：

| 层级 | 执行引擎 | 响应耗时 | 耗电 / 成本 | 负责事务 |
| :--- | :--- | :--- | :--- | :--- |
| **L0 确定性规则** | 本地正则 + 关键词规则 | `< 2ms` | 几乎为 0 | 验证码、快递取件码、标准银行动账、广告黑名单拦截 |
| **L1 端侧专用小模型** | 轻量 Embedding + ML Kit 中文 OCR + Sherpa-ONNX | `20–150ms` | 极低 | 本地语义检索、截图文字提取、离线唤醒词与短指令识别 |
| **L2 端侧微型 LLM（SLM）** | `Qwen3 0.6B` / `Qwen3 1.7B`（量化） | `300ms–2s` | 中（需严格限时与释放） | 非标准通知结构化、灵感自动归类打标、PII 脱敏、快捷回复草稿、离线急救对话 |
| **L3 云端旗舰模型（`muse-bot`）** | Frontier LLM + Multi-Agent | `1–10s` | 云端 Token | 复杂推理、长上下文分析、多工具编排、A2UI / Artifact 生成、跨 App 规划 |

### 明确不交给端侧的禁区
- **不做长文档总结**（端侧上下文建议严格控制在 `≤ 2048 tokens`）。
- **不做复杂多步 Tool Calling**（小模型函数调用稳定性远低于云端旗舰）。
- **不常驻后台持续跑 LLM**（连续推理 2 分钟即可导致手机发热并掉电 `3%–5%`）。

---

## 2. 端侧引擎与模型矩阵拍板

### 2.1 推理引擎选型

| 引擎 | 优势 | 适用角色 | 建议 |
| :--- | :--- | :--- | :--- |
| **[React Native ExecuTorch](https://docs.swmansion.com/react-native-executorch/docs/fundamentals/supported-models)** | Software Mansion 出品，原生 Expo Plugin，一套库同时提供 `useLLM` + `useEmbeddings` + 视觉/语音；底层自动调度 Android XNNPACK (CPU) / Vulkan (GPU) / 高通 QNN (NPU) | **首选主力引擎** | **推荐首选** |
| **[`llama.rn`](https://www.xybrid.ai/blog/react-native-on-device-llm)** | 直接封装 `llama.cpp`，支持加载任意 Hugging Face GGUF 量化模型与 Android OpenCL GPU 加速，精细控制 `n_ctx` 与内存 | **备选引擎**（需自由换冷门 GGUF 模型时） | 备选 |
| **Android ML Kit Text Recognition (Chinese)** | 体积仅 ~5MB，原生 Kotlin 秒级离线中文 OCR，零大模型内存开销 | **端侧截图识字专用** | **Phase 1 优先接入** |

### 2.2 端侧 4 类轻量模型配置表（全部 Wi-Fi 按需下载，严禁打进 APK）

| 模型角色 | 推荐具体模型 | 量化体积 | 内存峰值 | 关键配置提醒 |
| :--- | :--- | :--- | :--- | :--- |
| **极速整理 SLM（默认）** | `Qwen3 0.6B`（int4 / 8da4w） | ~400 MB | ~750 MB | **必须关闭 thinking 思考模式**，输出直出 JSON，`maxTokens ≤ 256` |
| **进阶中文 SLM（旗舰机可选）** | `Qwen3 1.7B`（int4） | ~1.1 GB | ~1.8 GB | 仅在 `RAM ≥ 12GB` 机型（如国行三星旗舰）推荐开启 |
| **本地语义向量（Embedding）** | 轻量多语言 Embedding（如 `bge-small-zh` / `MiniLM`） | ~45–90 MB | ~150 MB | 极省电，可长期配合 `expo-sqlite` 跑增量索引 |
| **离线中文 OCR** | ML Kit Chinese OCR | ~5 MB | ~50 MB | 零等待，专为账单/睡眠/快递截图本地转文字 |

---

## 3. 引入端侧模型后解锁的 9 大高价值场景

### A. 信息整理与输入前置（省 Token + 零等待）

1. **通知栏智能降噪与结构化入库（Silence Gate + Extractor）**
   - `NotificationListenerService` 每天收到上百条通知：先过 L0 正则，漏网的非标准通知（如“明天上午十点项目评审改到 302 会议室”、“顺丰快递已放丰巢”）交给 `Qwen3 0.6B` 本地提取 `{ category, title, time, code, importance }`。
   - 广告、营销、无关群聊直接在手机端丢弃，**高价值结构化卡片直接写入本地 SQLite，不消耗一分钱云端 Token**。
2. **灵感与语音速记秒级整理（Auto-Triage）**
   - 用户在桌面 W2/W4 随手说或打一句零散的话（如“下周三前记得给爸妈买血压计顺便查下医保报销”），端侧 `0.5s` 自动拆解为：标准标题 + 归属空间（`Goal` / `Idea` / `Task`）+ 截止日期 + 2–3 个标签，**地铁/电梯断网照样秒整理**。
3. **全量个人记忆离线语义检索（Offline RAG）**
   - 端侧 Embedding 为本地 `expo-sqlite` 里的历史聊天、灵感、目标、健康日志生成向量索引。
   - 用户搜索“上次体检血脂指标”或“之前看中的露营灯”，即使无网也能按语义直接召回原消息，发往云端对话前也可先在端侧精准捞出最相关的 3 条历史记忆拼进上下文。
4. **对话自动命名与轻量摘要**
   - 侧边对话超过 2 轮自动由端侧生成 `≤ 8` 字中文标题，替代向云端发起额外命名请求。

### B. 隐私安全与合规护城河

5. **云端请求前置 PII 隐私脱敏盾（Local Privacy Shield）**
   - 在把截图 OCR 文字、账单或聊天内容发给云端 `muse-bot` 前，由端侧 L0 正则 + `Qwen3 0.6B` 自动识别并替换敏感实体：
     - 手机号 → `[PHONE_1]`、银行卡/身份证 → `[ID_1]`、精确门牌号 → `[ADDR_1]`、姓名 → `[PERSON_1]`。
   - 映射表仅留存在手机内存里；云端基于脱敏文本完成复杂推理返回后，端侧自动把占位符无感还原给用户。**真正实现“云端替你思考，但拿不到你的真实证件与私密信息”。**
6. **纯本地私密空间（100% 离线模式）**
   - 针对私密日记、情绪倾诉或高度敏感的健康记录（睡眠/心率），允许用户勾选「仅本机处理」：数据永不上传云端，由端侧小模型在本机生成温和的回顾与情绪总结。

### C. 交互提速与 Android 原生协同

7. **通知栏与聊天的毫秒级智能回复草稿（Smart Reply）**
   - 收到微信/短信通知或 Muse 提问时，端侧在 `300ms` 内生成 2–3 个极简口语候选回复（如「好的，马上到」「正在开会，晚点回你」），直接渲染为通知栏快捷按钮或输入框上方微胶囊，点一下即可借 `RemoteInput` 静默发出。
8. **截图本地 OCR + 隐私裁剪预处理**
   - 用户拍账单、白板或分享三星健康睡眠截图时，先由端侧 ML Kit 瞬间提取纯文本，只把精简结构化文本发给云端（节省昂贵的云端 Vision 多模态费用和上传流量），仅当需要理解复杂图表/UI 视觉细节时才上传原图。
9. **弱网 / 飞行模式离线急救助手**
   - 当手机处于飞机上、地下车库或后端临时不可达时，App 顶栏平滑切换为「离线模式（端侧守护）」：基础指令（记灵感、查本地日程、查今日步数、搜历史记录、设本地提醒）无缝由端侧模型接管，网络恢复后静默同步给云端。

---

## 4. 电量、发热与内存管控铁律（生产级防翻车）

手机端跑模型最怕“用户没感觉变聪明，先觉得手机烫和掉电快”，必须写死以下 5 条硬护栏：

1. **按需下载 + 校验**：模型绝不打进安装包；设置页提供「端侧隐私 AI 中心」，仅在 Wi-Fi 下通过 `expo-file-system` 下载，下载完强制做 SHA-256 完整性校验，并提供一键删除释放存储。
2. **懒加载 + 60 秒空闲自动释放（`release()`）**：平时不驻留内存；触发整理任务时加载，连续 60 秒无新请求立即调用 `release()` 彻底归还 RAM，绝不拖累 Android 后台守护进程被系统 LMK 强杀。
3. **电量与温控门控（Battery & Thermal Guard）**：
   - 未充电且电量 `< 20%` → 自动跳过 L2 端侧 LLM，降级为 L0 规则或走云端。
   - 电池温度 `> 40°C` 或系统可用内存 `< 1.5GB` → 禁止拉起 `1.7B` 模型。
4. **单次超时熔断**：端侧 SLM 单次推理硬性限制 `maxTokens ≤ 256`、`timeout ≤ 8000ms`；超时或输出非合法 JSON 立即 abort 并无缝回退云端。
5. **批量整理仅限夜间充电窗口**：历史聊天批量向量化、全天通知汇总整理等批处理任务，全部交由 Android `WorkManager` 设约束 `setRequiresCharging(true)`，只在夜间插电息屏时静默完成。

---

## 5. 统一调度层设计（`src/ai/local/localAIEngine.ts`）

业务代码绝不直接耦合某个推理库，统一通过 `LocalAIEngine` 调用，自带端云降级能力：

```ts
export type LocalTaskKind =
  | 'notification_extract'
  | 'idea_triage'
  | 'pii_redact'
  | 'smart_reply'
  | 'chat_title'
  | 'offline_qa';

export interface LocalExecutionPolicy {
  preferLocal: boolean;
  allowCloudFallback: boolean;   // 纯本地私密模式设为 false
  maxTokens: number;
  timeoutMs: number;
}

export interface LocalAIEngine {
  /** 检查当前机型 RAM、电量、温度及模型下载状态 */
  canRunLocalSLM(): Promise<{ ok: boolean; reason?: string }>;
  /** L1：本地中文 OCR（ML Kit） */
  extractTextFromImage(imageUri: string): Promise<string>;
  /** L1：生成本地检索向量（Embedding） */
  embedText(text: string): Promise<Float32Array>;
  /** L2：结构化 JSON 抽取与分类（自动关闭 thinking 模式） */
  runStructuredTask<T>(
    kind: LocalTaskKind,
    input: string,
    policy?: Partial<LocalExecutionPolicy>
  ): Promise<{ data: T; executedOn: 'local' | 'cloud' }>;
  /** 主动释放原生推理内存 */
  releaseModel(): Promise<void>;
}
```

---

## 6. 分阶段演进路线图（零干扰主线）

- **Phase 1（极轻起步 · 零 LLM 体积）**：
  - [x] 落地 L0 通知/验证码/账单正则提取引擎 + 本地 PII 正则脱敏映射表。
  - [x] 集成 Android ML Kit 中文 OCR（~5MB），实现分享截图先本机转文字再按需发云端。
- **Phase 1 落地说明**：
  - L0：`src/ai/local/l0Extractors.ts`；通知监听缓存 + 前台 `useLocalNotificationL0` 写入本地 `local_notifications` 表，原文不上传。
  - PII：`src/ai/local/piiRedaction.ts`；聊天请求出口统一替换占位符，聊天/审批/工具结果在本机还原，设备工具参数在原生调用前还原。
  - OCR：分享图片经 `recognizeTextFromUri` 本机识别，默认按“文字 / 原图”路由；原图走多模态图片 part。
- **Phase 2（本地语义大脑 · ~60MB）**：
  - [ ] 通过 Feature Flag 接入 `react-native-executorch` 的 `useEmbeddings`，给本地 `expo-sqlite` 聊天与灵感库建立离线语义搜索（仅夜间充电增量补全）。
- **Phase 3（端侧微 LLM 满血 · Wi-Fi 按需下载）**：
  - [ ] 在 `/settings/local-ai` 上线模型下载管理器（支持 `Qwen3 0.6B` / 旗舰机可选 `Qwen3 1.7B`，带电量/温控护栏与 60s 空闲 `release()`）。
  - [ ] 依次开放：通知智能降噪、灵感秒级自动归类、Smart Reply 快捷草稿、纯本地私密总结与弱网离线急救模式。

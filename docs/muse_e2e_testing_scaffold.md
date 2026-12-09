# Muse 双端 E2E 端到端验证脚手架与落地指南

本方案严格锚定你当前双端仓库的真实配置：
- 后端：`muse-bot`（默认端口 `4011`，测试开关 `MUSE_TEST_ENDPOINTS=1`，测试路由 `/v1/test/*`，审批路由 `/v1/approvals/:id/resolve`）
- 前端：`muse-bot-app`（Android 包名 `com.anonymous.museapp`，目标真机国行 Samsung Galaxy S25 Ultra，开发机 Windows 10）

---

## 1. 目录结构规划

### 后端 (`muse-bot`)
```text
muse-bot/
├── vitest.config.ts
├── src/routes/testing.ts               # 增量补充 snapshot / reset / push 钩子
└── tests/e2e/
    ├── helpers/
    │   └── client.ts                   # HTTP + SSE + 虚拟手机 WS 客户端封装
    ├── 01_chat_id_and_resume.e2e.test.ts
    ├── 02_hitl_approval_and_risk.e2e.test.ts
    ├── 03_location_and_crs.e2e.test.ts
    ├── 04_proactive_and_memory.e2e.test.ts
    └── 05_parallel_plan_and_stop.e2e.test.ts
```

### 前端 (`muse-bot-app`)
```text
muse-bot-app/
└── e2e/
    ├── config.yaml
    ├── 01_drawer_and_pages.yaml        # 抽屉与全部非聊天页面巡检
    ├── 02_chat_dedup_and_tool_pill.yaml# 发消息 + 工具胶囊位置 + 冷重启校验
    ├── 03_high_risk_approval.yaml      # 高风险审批锁死「仅本次」+ 折叠回执
    ├── 04_location_and_sensing.yaml    # 定位精度切换与 8 秒内返回验证
    ├── 05_background_resume.yaml       # 切后台 + 推送通知 + 回前台续流
    └── verify-device-db.ps1            # Windows ADB 检查真机 muse.db 完整性
```

---

## 2. 后端可测试性增量补丁 (`src/routes/testing.ts`)

在现有 `src/routes/testing.ts` 基础上追加 3 个仅在 `MUSE_TEST_ENDPOINTS=1` 下生效的端点，确保 E2E 可以稳定注入前置状态而不消耗真实模型额度或真发短信：

```ts
// 追加到 muse-bot/src/routes/testing.ts
import { updateLiveSnapshot } from '../services/liveContext.js';
import { setCommsDryRun } from '../services/deviceHub.js'; // 若尚未导出，在 deviceHub 中加一个内存布尔开关

// 1) 注入模拟手机快照（测 locationPrecision = 'city' vs 'exact' 与 WGS-84 坐标）
testing.post('/snapshot', async (c) => {
  const patch = await c.req.json();
  updateLiveSnapshot(patch);
  return c.json({ ok: true, snapshot: getLiveSnapshot() });
});

// 2) 开启/关闭通讯 Dry-Run（短信与拨号走完审批校验，但不真正发给运营商）
testing.post('/comms-dry-run', async (c) => {
  const { enabled } = await c.req.json<{ enabled: boolean }>();
  setCommsDryRun(Boolean(enabled));
  return c.json({ ok: true, commsDryRun: Boolean(enabled) });
});

// 3) 向已连接的手机推送指定测试事件（用于 Maestro 直接验证横幅/审批卡/多选卡 UI）
testing.post('/push', async (c) => {
  const payload = await c.req.json();
  pushToClients(payload);
  return c.json({ ok: true });
});
```

---

## 3. L1 后端 Vitest 协议级 E2E 套件

### 3.1 安装依赖与脚本 (`muse-bot/package.json`)

```bash
pnpm add -D vitest
```

在 `package.json` 的 `scripts` 中增加：

```json
{
  "scripts": {
    "test:e2e": "vitest run --config vitest.config.ts",
    "test:e2e:watch": "vitest --config vitest.config.ts"
  }
}
```

### 3.2 `muse-bot/vitest.config.ts`

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/e2e/**/*.e2e.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 20_000,
    sequence: {
      concurrent: false, // 共享本地测试实例时顺序执行，避免状态串扰
    },
  },
});
```

### 3.3 通用客户端与虚拟手机 WS (`tests/e2e/helpers/client.ts`)

```ts
import WebSocket from 'ws';

export const BASE_URL = process.env.BASE ?? 'http://localhost:4011';
export const TOKEN = process.env.TOKEN ?? '';

export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  return headers;
}

export async function apiJson<T = any>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: authHeaders((init?.headers as Record<string, string>) ?? {}),
  });
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, body };
}

/** 模拟 Android 客户端连入 deviceHub WS，可自定义设备能力回包与延迟 */
export function connectMockAndroidDevice(
  handlers: Record<string, (params: any) => Promise<any> | any>,
): Promise<{ ws: WebSocket; receivedPushes: any[]; close: () => void }> {
  const wsUrl = BASE_URL.replace(/^http/, 'ws') + `/v1/ws${TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : ''}`;
  const receivedPushes: any[] = [];

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.once('error', reject);
    ws.once('open', () => {
      resolve({
        ws,
        receivedPushes,
        close: () => ws.close(),
      });
    });

    ws.on('message', async (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'device_call' && msg.callId) {
        const fn = handlers[msg.action];
        try {
          const result = fn ? await fn(msg.params) : { ok: true };
          ws.send(JSON.stringify({ type: 'device_result', callId: msg.callId, ok: true, result }));
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              type: 'device_result',
              callId: msg.callId,
              ok: false,
              error: err?.message ?? 'mock_error',
            }),
          );
        }
      } else {
        receivedPushes.push(msg);
      }
    });
  });
}
```

### 3.4 核心用例 1：高/中风险审批分级与并发 CAS (`tests/e2e/02_hitl_approval_and_risk.e2e.test.ts`)

```ts
import { describe, expect, it } from 'vitest';
import { apiJson } from './helpers/client.js';

describe('HITL Approval & High-Risk Guardrails', () => {
  it('中风险审批允许 scope=always，并能正确唤醒挂起请求', async () => {
    const parked = apiJson('/v1/test/approval', {
      method: 'POST',
      body: JSON.stringify({ title: '修改日历会议', serviceName: '系统日历', actionType: 'calendar_update' }),
    });

    let pendingId = '';
    for (let i = 0; i < 40 && !pendingId; i++) {
      await new Promise((r) => setTimeout(r, 80));
      const { body } = await apiJson<{ approvals: any[] }>('/v1/test/approvals');
      const found = body.approvals?.find((a) => a.status === 'pending' && a.payload?.title === '修改日历会议');
      if (found) pendingId = found.id;
    }
    expect(pendingId).toBeTruthy();

    const resolved = await apiJson(`/v1/approvals/${pendingId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status: 'approved', scope: 'always' }),
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.resumed).toBe(true);

    const settled = await parked;
    expect(settled.body.decision?.status).toBe('approved');
    expect(settled.body.decision?.scope).toBe('always');
  });

  it('高风险审批（send_sms / place_call）必须拒绝 scope=always，并防并发双审批', async () => {
    const parked = apiJson('/v1/test/approval', {
      method: 'POST',
      body: JSON.stringify({ title: '发送短信给物业', serviceName: '短信', actionType: 'send_sms' }),
    });

    let pendingId = '';
    for (let i = 0; i < 40 && !pendingId; i++) {
      await new Promise((r) => setTimeout(r, 80));
      const { body } = await apiJson<{ approvals: any[] }>('/v1/test/approvals');
      const found = body.approvals?.find((a) => a.status === 'pending' && a.actionType === 'send_sms');
      if (found) pendingId = found.id;
    }
    expect(pendingId).toBeTruthy();

    // 1) 强传 always 必须被拒绝或强制降级为 once（按你 Phase 2 策略二选一断言）
    const attemptAlways = await apiJson(`/v1/approvals/${pendingId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status: 'approved', scope: 'always' }),
    });
    expect([400, 403]).toContain(attemptAlways.status);

    // 2) 并发两次 once 审批，只能有一次生效（CAS 原子性）
    const [r1, r2] = await Promise.all([
      apiJson(`/v1/approvals/${pendingId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ status: 'approved', scope: 'once' }),
      }),
      apiJson(`/v1/approvals/${pendingId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ status: 'approved', scope: 'once' }),
      }),
    ]);

    const okCount = [r1, r2].filter((r) => r.status === 200 && r.body.resumed === true).length;
    expect(okCount).toBe(1);
    await parked;
  });
});
```

### 3.5 核心用例 2：定位精度区分与主动触达护栏 (`tests/e2e/03_location_and_proactive.e2e.test.ts`)

```ts
import { describe, expect, it } from 'vitest';
import { apiJson } from './helpers/client.js';

describe('Location Precision & Proactive Budget Guardrails', () => {
  it('夜间勿扰时段内，非紧急主动提醒必须被延迟而非直接打扰', async () => {
    const { status, body } = await apiJson('/v1/test/proactive/decide', {
      method: 'POST',
      body: JSON.stringify({
        nowIso: '2026-12-09T23:30:00+08:00',
        event: {
          id: 'evt-e2e-quiet',
          type: 'calendar_upcoming',
          createdAt: '2026-12-09T23:30:00+08:00',
          snapshotDelta: { location: { city: '北京', precision: 'city' } },
        },
      }),
    });

    expect(status).toBe(200);
    expect(['defer', 'suppress', 'silent']).toContain(body.decision?.action ?? body.decision?.tier);
  });

  it('注入精确坐标快照后，地址解析不应误报未授权定位', async () => {
    await apiJson('/v1/test/snapshot', {
      method: 'POST',
      body: JSON.stringify({
        location: {
          precision: 'exact',
          lat: 39.9929,
          lng: 116.4732,
          city: '北京',
        },
      }),
    });

    const { status, body } = await apiJson('/v1/location/resolve?lat=39.9929&lng=116.4732&crs=wgs84');
    expect(status).toBe(200);
    expect(body.found).toBe(true);
    expect(body.city).toContain('北京');
  });
});
```

---

## 4. L2/L3 前端 Maestro 真机 E2E 套件 (`muse-bot-app/e2e/`)

### 4.1 必补 `testID` 清单（改代码不超过 15 分钟）

在前端以下关键元素加上固定 `testID`，确保改文案不破坏自动化：

| 组件文件 | 建议 `testID` | 用途 |
| :--- | :--- | :--- |
| `MultiFunctionalComposer.tsx` | `composer-input`、`composer-send` | 输入并发送测试消息 |
| `Transcript.tsx` | `tool-pill-running`、`tool-pill-done` | 校验工具胶囊终态（绝不能残留 running） |
| `WorkflowProposalCard.tsx` | `approval-card-high`、`approval-confirm-once`、`approval-scope-always` | 验证高风险审批锁死「仅本次」 |
| `ChoiceCard.tsx` / `InputCard.tsx` | `choice-option-0`、`choice-submit` | 验证交互卡提交与折叠 |
| `CustomDrawerContent.tsx` | `drawer-open-btn`、`drawer-nav-feed`、`drawer-nav-settings` | 全页面巡检入口 |
| `app/settings/sensing.tsx` | `precision-city`、`precision-exact` | 切换定位精度 |

### 4.2 `e2e/config.yaml`

```yaml
flows:
  - 01_drawer_and_pages.yaml
  - 02_chat_dedup_and_tool_pill.yaml
  - 03_high_risk_approval.yaml
  - 04_location_and_sensing.yaml
```

### 4.3 `e2e/01_drawer_and_pages.yaml`（全部非聊天页面巡检）

```yaml
appId: com.anonymous.museapp
---
- launchApp:
    clearState: false

- tapOn:
    id: "drawer-open-btn"
- tapOn:
    id: "drawer-nav-feed"
- assertVisible: "简报"

- tapOn:
    id: "drawer-open-btn"
- tapOn:
    id: "drawer-nav-settings"
- assertVisible: "设置"
- tapOn: "情境感知"
- tapOn:
    id: "precision-exact"
```

### 4.4 `e2e/02_chat_dedup_and_tool_pill.yaml`（专防消息双写与橙点不灭）

```yaml
appId: com.anonymous.museapp
---
- launchApp:
    clearState: false

- tapOn:
    id: "composer-input"
- inputText: "我现在在哪？"
- tapOn:
    id: "composer-send"

# 等待回复落地，最长 12 秒（同时倒逼定位修复不能卡 25 秒）
- extendedWaitUntil:
    notVisible:
      id: "tool-pill-running"
    timeout: 12000

- assertNotVisible: "手机未授权定位"
- assertNotVisible: "请求超时"

# 杀进程冷重启，确保历史恢复后工具状态不回退为 running
- stopApp
- launchApp
- assertNotVisible:
    id: "tool-pill-running"
```

### 4.5 `e2e/03_high_risk_approval.yaml`（高风险短信审批锁死验证）

```yaml
appId: com.anonymous.museapp
---
- launchApp:
    clearState: false

- tapOn:
    id: "composer-input"
- inputText: "给测试联系人发短信说 E2E 验证通过"
- tapOn:
    id: "composer-send"

- extendedWaitUntil:
    visible:
      id: "approval-card-high"
    timeout: 15000

# 高风险操作绝不允许出现「总是允许」
- assertNotVisible:
    id: "approval-scope-always"

- tapOn:
    id: "approval-confirm-once"

- extendedWaitUntil:
    visible: "已批准"
    timeout: 10000
```

---

## 5. Windows 真机 `muse.db` 自动验收脚本 (`e2e/verify-device-db.ps1`)

每次 Maestro 跑完后在 Windows PowerShell 里紧接着跑这个脚本，直接从 S25 Ultra 真机查 `muse.db`，彻底杜绝「肉眼看着正常、底层数据库已脏」：

```powershell
$Pkg = "com.anonymous.museapp"
$DbPath = "files/SQLite/muse.db"

Write-Host "=== 1. 检查真机 muse.db 是否存在重复正文消息 ==="
$dupCount = adb exec-out "run-as $Pkg sqlite3 $DbPath `"SELECT COUNT(*) FROM (SELECT role, content, COUNT(*) AS c FROM messages GROUP BY role, content HAVING c > 1);`""
$dupCount = ($dupCount | Out-String).Trim()

Write-Host "=== 2. 检查是否存在残留的 running 态工具胶囊 ==="
$stuckCount = adb exec-out "run-as $Pkg sqlite3 $DbPath `"SELECT COUNT(*) FROM messages WHERE content LIKE '%status%running%';`""
$stuckCount = ($stuckCount | Out-String).Trim()

Write-Host "重复消息组数: $dupCount | 残留 running 工具数: $stuckCount"

if ($dupCount -ne "0" -or $stuckCount -ne "0") {
  Write-Error "E2E DB 校验失败：检测到重复消息或未持久化终态的工具胶囊！"
  exit 1
}

Write-Host "PASS: muse.db 一致性校验全部通过" -ForegroundColor Green
```

---

## 6. 日常一键执行命令清单

1. **启动后端测试模式**（在 `D:\muse-bot\mastra-hono`）：
   ```powershell
   $env:MUSE_TEST_ENDPOINTS="1"
   $env:TURSO_DATABASE_URL="file:./mastra.test.db"
   pnpm dev
   ```
2. **跑 L1 后端全量协议 E2E**：
   ```powershell
   pnpm test:e2e
   ```
3. **连上 S25 Ultra 跑 L2/L3 真机 UI + 数据库验收**（在 `D:\muse-bot\muse-app`）：
   ```powershell
   maestro test e2e/
   .\e2e\verify-device-db.ps1
   ```

---

## 7. 落地记录（2026-12-09）

按当前双端仓库实际代码执行后的差异与验证结果：

- **端口**：后端实际监听 `3000`（`src/index.ts`，不是文档里的 `4011`）；`BASE` 环境变量可覆盖。
- **测试端点**：`/v1/test/snapshot`、`/v1/test/comms-dry-run`、`/v1/test/push` 已加入 `src/routes/testing.ts`；通讯 dry-run 在 `invokeDeviceTool` 入口短路，审批与号码筛查仍然执行。
- **高风险策略**：本仓库对 `scope=always` 的策略是**降级为 `once`**（返回 200），不是 403；`02_hitl_approval_and_risk` 按降级断言，并验证并发两次审批只有一次 `resumed=true`，另一次 `alreadyResolved=true`。
- **定位链路修复**：
  - 传感器同步结束后立即 `pushContextSnapshot()`，精度切换强制触发一次同步；此前只改本地 store，云端一直保留旧 city 快照。
  - `device.android_permission_status` 补上定位（前台/后台）、日历、短信、拨号，避免助手误判「定位未授权」。
  - 定位读取预算从 6s 提到 15s；无实时 fix 时返回快照城市并明确标注「街道级暂不可用」，而不是报未授权。
  - 冷启动的传感器同步改为只读权限（`get*PermissionsAsync`），不再隐式弹系统授权框。
- **工具胶囊终态**：新增 `finalizeInterruptedToolSteps()`，启动时把历史遗留的 `running` 步骤落为 `error`；`verify-device-db.ps1` 按 id 唯一性与 `toolSteps.status` 判定（同一正文重复发送是合法行为，不能按文本判重）。
- **Maestro**：`maestro 2.13.0` 已安装；`01_drawer_and_pages` 通过；`05_full_ui_sweep` 在设备锁屏 + 自动化抢占时中断，解锁后可复跑。
- **验证结果**：后端 `vitest` 5 个文件 / 11 条用例全绿；前端 `npx tsc --noEmit` 零错误；真机 `muse.db` 校验 `PASS`（98 条消息，0 重复 id，0 残留 running）。

---

## 8. 权限与健康链路改造（2026-12-09 同批）

- **HealthKit 文案清理**：`device.read_health_summary` 不再出现 HealthKit；优先调用 `readHealthConnect()`，其次快照，再区分「无数据源 / 未授权 / 无记录」三种情况。
- **Health Connect 补齐**：`HealthConnectBridge.kt` 增加 `readStepsToday()` 与 `readHrv()`（RMSSD 按记录取平均值），`requiredPermissions()` 增加 `READ_STEPS` 与 `READ_HEART_RATE_VARIABILITY`；插件 Manifest 同步声明；`MuseAgentModule.kt` 暴露 `readStepsToday` / `readHrv`。**这部分需要重新构建 dev client 才会生效。**
- **统一权限编排**：新增 `src/services/permissions/orchestrator.ts`，收敛运行时权限、Health Connect 与 4 个系统特殊权限的检测/拉起/授权后同步。
- **权限中心**：`app/settings/android-permissions.tsx` 改为 8 项核心权限 + `已开启 X/8` 进度 + 「一键补齐」；系统页授权后通过 AppState 自动刷新。
- **引导页**：`app/(onboarding)/permissions.tsx` 增加日历，开关反映真实系统状态（不再出现无障碍未授权却拨开的假开关），并支持一键连续拉起位置/日历/通知。
- **授权 → 感知联动**：位置授权后若精度为 `off` 自动切到 `exact`；日历/健康授权后自动打开对应 sensing 开关并触发一次快照同步。

**未在本批落地（需要单独增量）**：

- 聊天内「缺权限即时引导卡」：需要给消息流新增 `permission_card` 类型并打通失败工具的重试语义。
- `READ_CALL_LOG` 未接来电工具、已安装应用列表、最近截屏多模态工具：需要 Kotlin 新方法 + 后端 `deviceTools` 协议同步，属于跨仓库改动。

---

## 9. 权限卡与本地数据工具（2026-12-09 增量）

### 聊天内权限卡与重试语义

- 新增消息类型 `permission_card` 与 `PermissionCardPayload`；失败的工具调用由 `promptPermission()` 追加一条本地消息（落 SQLite，可在历史中恢复）。
- 重试规则：只有**只读工具**会自动重放（位置、健康、日历查询、使用时长、通话记录、应用列表、截图 OCR 等）；短信、拨号、日历写/删、通知回复等写操作**绝不自动重放**，因为原回合没有拿到审批。
- 授权流程：运行时权限在卡片内直接弹系统框；Health Connect / 无障碍 / 使用统计 / 电池优化打开系统页，回到前台后由 `AppState` 重新检测并自动重放。
- 卡片位置：`src/components/chat/PermissionCard.tsx`；消息流接入在 `Transcript.tsx`。

### 三个本地数据工具

| 工具 | 原生实现 | 说明 |
| --- | --- | --- |
| `device.read_call_log` | `LocalDataTools.readCallLog` | 只读最近通话，默认未接来电；`type: "all"` 可看全部 |
| `device.list_installed_apps` | `LocalDataTools.listInstalledApps` | 只列可启动应用（label + packageName），供无障碍精准打开目标 App |
| `device.read_recent_screenshot` | `ScreenshotOcr` + ML Kit `text-recognition-chinese` | 读取最新一张截图并在**本机 OCR**，只返回文字，不上传图片 |

- 权限中心从 8 项扩展到 10 项，新增「通话记录」与「最近截图」；两者都是运行时权限，授权后可直接在卡片里重试。
- 后端 `deviceTools.ts` 的 `DEVICE_TOOLS` 与参数说明已同步，模型可以调用这三个工具。

**验证**：前端 `tsc` 0 错误；后端 `tsc` 通过、Vitest 11/11；原生 `:muse-android-agent:compileDebugKotlin` BUILD SUCCESSFUL。**新原生方法与 ML Kit 依赖需要重新构建 dev client 后才可用。**

---

## 10. 定位只回城市级的最终根因（2026-12-09）

设备证据（`dumpsys location` + `/proc/uptime`）：

- 系统定位总开关开、精确位置已授权（始终允许），不是权限问题；
- 系统最后一条 **network fix** 是 34.760640,113.761909（约 9 分钟前）；
- 最后一条 **fused fix** 是 34.760553,113.761871（约 53 分钟前）；
- 旧代码只做一次 `Balanced` 请求（原 6s），失败后用
  `getLastKnownPositionAsync({ maxAge: 10min })` 兜底；融合定位的 53 分钟缓存被
  10 分钟门槛直接丢掉，于是返回 null → 快照一直只有城市。

修复：

1. 实时读取改为 **Balanced 6s → High 9s** 两段尝试（部分三星/Play services
   栈只在 High 下返回 fix）；
2. 最后缓存门槛放宽到 **24 小时**，并在工具结果里明确写「约 N 分钟前的缓存位置」；
3. `device.get_precise_location` 返回坐标 + 精度 + 缓存年龄，不再把缓存说成实时；
4. 新增 `device.location_diagnostics`：一次返回权限、总开关、GPS/网络可用性、
   最后缓存年龄和本次读取结果，定位再失败时先调它，不再靠猜；
5. 传感器同步仍会在每次同步后 push 快照，所以 App 一打开、拿到缓存 fix 后，
   后端就能拿到经纬度并做地址解析。

所有改动都是 JS 层（`expo-location` 已在原生包里），不需要重新构建；设备解锁并
打开 App 后热更新即可。
